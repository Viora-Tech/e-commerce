//! Kit batch 12 (bulk round, 25 Dec): Settings › Checkout and Costs for profit, an A/B
//! rollout's results, reference pickers, the GST invoices app's next numbers and Queue figures,
//! Search & discovery's Overview, the Cart drawer's analytics, Back in stock's
//! Overview, and landed cost (`landed_cost.rs`) for purchase orders and inbound shipments.
//! Not `cartUpsell.analyticsCsv`: TS's audit trail logs it as an action (a store_activity row).
//! Anything whose TS order is not fixed (equal sort keys), a value JS would print or parse
//! differently, or an error TS would throw hands back.
use super::kit::{self, id};
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn precondition(msg: &'static str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

/// A whole number as JS prints it.
fn num(x: f64) -> V {
    V::F(x)
}

/// Date to the millisecond (what a JS `Date` holds).
fn ms(d: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp_millis(d.timestamp_millis()).unwrap_or(d)
}

fn iso(d: &DateTime<Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// Adjacent rows whose sort key (`key`) is equal: TS's order is not fixed, hand back.
fn ties<T: PartialEq>(keys: &[T], what: &str) -> R<()> {
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back(format!("two {what} sort the same (TS order is not fixed)")));
    }
    Ok(())
}

// ---- Settings › Checkout (core checkout/service.ts loadCheckoutSettings) ----------------------

/// `savedColours`: a colour the store picked (a #RRGGBB that is not the stock one).
fn saved_colours(prefs: &Value) -> (bool, bool) {
    let b = prefs.get("checkout").and_then(|c| c.get("branding"));
    let picked = |k: &str| {
        b.and_then(|b| b.get(k)).and_then(Value::as_str).is_some_and(|v| {
            v.len() == 7 && v.starts_with('#') && v[1..].bytes().all(|c| c.is_ascii_hexdigit()) && v.to_uppercase() != "#171717"
        })
    };
    (picked("accent"), picked("button"))
}

/// `checkoutSettings.get`.
pub async fn checkout_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "name", "preferences", "payments", "theme" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let name: Option<String> = row.as_ref().map(|r| r.get(0));
    let prefs: Value = row.as_ref().and_then(|r| r.get::<_, Option<Value>>(1)).unwrap_or(Value::Null);
    let payments_raw: Option<Value> = row.as_ref().and_then(|r| r.get::<_, Option<Value>>(2));
    let legacy: Value = row.as_ref().and_then(|r| r.get::<_, Option<Value>>(3)).unwrap_or(Value::Null);
    let payments = super::payment_settings::parse_payment_settings(payments_raw.as_ref()).to_value();
    // parseCheckoutSettings: `preferences.checkout` when preferences is an object.
    let raw = match &prefs {
        Value::Object(o) => o.get("checkout").cloned().filter(|v| !v.is_null()).unwrap_or(json!({})),
        _ => json!({}),
    };
    let mut settings = super::zparse::parse_or(zprog!("checkout_settings"), &raw, &json!({})).map_err(hand_back)?;
    let (accent, button) = saved_colours(&prefs);
    if !(accent && button) {
        let theme = super::kit_batch6::live_theme_settings(ctx, &legacy).await?;
        let schemes = theme.get("schemes").and_then(Value::as_array).ok_or_else(|| hand_back("theme without schemes"))?;
        let light = theme.get("lightScheme");
        let scheme = schemes.iter().find(|s| s.get("id") == light && light.is_some()).or_else(|| schemes.first());
        let brand = match scheme.and_then(|s| s.get("button")) {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) if s.is_empty() => None,
            Some(Value::String(s)) => Some(s.clone()),
            Some(_) => return Err(hand_back("scheme button not a string")),
        };
        if let Some(brand) = brand {
            let b = settings.get_mut("branding").and_then(Value::as_object_mut).ok_or_else(|| hand_back("branding"))?;
            if !accent {
                b.insert("accent".into(), Value::String(brand.clone()));
            }
            if !button {
                b.insert("button".into(), Value::String(brand));
            }
        }
    }
    let enabled: Vec<String> = payments["enabled"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect();
    let inactive = payments.get("inactive").and_then(Value::as_object);
    let methods: Vec<V> = enabled.iter().filter(|id| !inactive.is_some_and(|o| o.contains_key(id.as_str()))).map(|s| V::S(s.clone())).collect();
    let cod_fee = payments.get("adjustments").and_then(|a| a.get("cod")).cloned().filter(|v| !v.is_null()).unwrap_or(Value::Null);
    let pins = super::misc_reads::pincode_directory_installed().map_err(hand_back)?;
    Ok(V::obj()
        .set("settings", V::J(settings))
        .set("codEnabled", enabled.iter().any(|e| e == "cod"))
        .set("paymentMethods", V::A(methods))
        .set("codFee", V::J(cod_fee))
        .set("storeName", name.unwrap_or_default())
        .set("pincodeDirectory", pins)
        .build())
}

// ---- Settings › Costs for profit (core order/profit-service.ts profitCostsView) ------------

/// `profitCosts.get`.
pub async fn profit_costs(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "apps", "payments", "gstin" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let apps: Option<Value> = row.as_ref().and_then(|r| r.get::<_, Option<Value>>(0));
    let payments_raw: Option<Value> = row.as_ref().and_then(|r| r.get::<_, Option<Value>>(1));
    let gstin: Option<String> = row.as_ref().and_then(|r| r.get::<_, Option<String>>(2));
    let settings = super::payment_settings::parse_payment_settings(payments_raw.as_ref()).to_value();
    let enabled: Vec<String> = settings["enabled"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect();
    let takes_fee = |id: &str| id != "cod" && !super::profit::FEE_FREE.contains(&id);
    let gateways: Vec<String> = enabled.iter().filter(|g| takes_fee(g)).cloned().collect();
    let tables_on: HashSet<String> = gateways.iter().filter_map(|g| super::profit::fee_table(g)).collect();
    let fee_tables: Vec<V> = super::profit::FEE_TABLES.iter().filter(|t| tables_on.contains(**t)).map(|t| V::S(t.to_string())).collect();
    let costs = super::profit::profit_costs_value(apps.as_ref());
    let mut known: Vec<String> = Vec::new();
    let mut add = |s: String| {
        if !known.contains(&s) {
            known.push(s)
        }
    };
    for k in settings.get("providers").and_then(Value::as_object).into_iter().flat_map(|o| o.keys()) {
        add(k.split('~').next().unwrap_or(k).to_string());
    }
    for v in settings.get("inactive").and_then(Value::as_object).into_iter().flat_map(|o| o.values()) {
        for x in v.as_array().into_iter().flatten() {
            add(x.as_str().ok_or_else(|| hand_back("inactive entry not a string"))?.to_string());
        }
    }
    for k in ["gatewayFees", "gatewayMethodFees"] {
        for x in costs.get(k).and_then(Value::as_object).into_iter().flat_map(|o| o.keys()) {
            add(x.clone());
        }
    }
    let mut other: Vec<String> = known.into_iter().filter(|id| takes_fee(id) && !enabled.contains(id)).collect();
    other.sort_by(|a, b| crate::collate::locale_cmp(a, b));
    // realFeeAverages: the last 30 days' payments with a gateway fee.
    let since = ms(Utc::now()) - Duration::days(30);
    // rust-api-ok: grouped by provider and method (a handful of rows)
    let rows = query_c(
        ctx,
        r#"select "provider", "method_detail", count(*)::int8, sum(coalesce("settled_base_paise", "amount_paise"))::int8, sum(greatest(0, "fee_paise" - coalesce("fee_tax_paise", round("fee_paise" * 1800.0 / 11800))))::int8 from "payment" where ("payment"."store_id" = $1 and "payment"."fee_paise" is not null and "payment"."status" in ('captured', 'refunded') and "payment"."amount_paise" > 0 and "payment"."created_at" >= $2) group by "payment"."provider", "payment"."method_detail""#,
        &[&sid, &since],
    )
    .await?;
    let mut groups: Vec<(String, String, i64, i64, i64)> = Vec::new();
    for r in &rows {
        let provider: String = r.get(0);
        let method: Option<Value> = r.get(1);
        let (g, rate) = super::profit::fee_average_key(&provider, method.as_ref());
        let (n, amt, fee): (i64, i64, i64) = (r.get(2), r.get(3), r.get(4));
        match groups.iter_mut().find(|x| x.0 == g && x.1 == rate) {
            Some(e) => {
                e.2 += n;
                e.3 += amt;
                e.4 += fee;
            }
            None => groups.push((g, rate, n, amt, fee)),
        }
    }
    let mut groups: Vec<_> = groups.into_iter().filter(|g| g.3 > 0).collect();
    groups.sort_by(|a, b| crate::collate::locale_cmp(&format!("{}:{}", a.0, a.1), &format!("{}:{}", b.0, b.1)));
    let real: Vec<V> = groups
        .into_iter()
        .map(|(g, rate, n, amt, fee)| V::obj().set("gateway", g).set("rateId", rate).set("payments", n).set("amountPaise", amt).set("feeBeforeGstPaise", fee).build())
        .collect();
    // feeGstClaimable
    let regs: Vec<Option<String>> = query_c(ctx, r#"select "registration_type" from "gst_registration" where ("gst_registration"."store_id" = $1 and "gst_registration"."cancelled_at" is null)"#, &[&sid]).await?.iter().map(|r| r.get(0)).collect();
    let claimable = if regs.is_empty() { gstin.is_some_and(|g| !g.is_empty()) } else { regs.iter().any(|t| t.as_deref() == Some("regular")) };
    let methods_on = !fee_tables.is_empty();
    Ok(V::obj()
        .set("costs", V::J(costs))
        .set("gateways", V::A(gateways.into_iter().map(V::S).collect()))
        .set("otherGateways", V::A(other.into_iter().map(V::S).collect()))
        .set("realFees", V::A(real))
        .set("feeTables", V::A(fee_tables))
        .set("methodRatesOn", methods_on)
        .set("codOn", enabled.iter().any(|e| e == "cod"))
        .set("gstClaimable", claimable)
        .build())
}

// ---- Rollouts (core rollouts/ab-service.ts rolloutAbResults) ---------------------------------

fn ab_rate(part: f64, whole: f64) -> f64 {
    if whole > 0.0 {
        part / whole
    } else {
        0.0
    }
}

/// `rollouts.results`.
pub async fn rollout_results(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let rid = id(&i.uuid("id")?)?;
    let Some(r) = query_opt_c(ctx, r#"select "audience", "started_at", "ended_at" from "rollout" where "rollout"."id" = $1"#, &[&rid]).await? else {
        return Err(kit::not_found("Rollout not found"));
    };
    let audience: Option<Value> = r.get(0);
    let Some(audience) = audience.filter(|a| !a.is_null()) else { return Ok(V::Null) };
    let target = match audience.get("target") {
        Some(Value::Number(n)) => V::J(Value::Number(n.clone())),
        Some(Value::Null) => V::Null,
        _ => return Err(hand_back("audience target missing or odd")),
    };
    let started: Option<DateTime<Utc>> = r.get::<_, Option<DateTime<Utc>>>(1).map(ms);
    let ended: Option<DateTime<Utc>> = r.get::<_, Option<DateTime<Utc>>>(2).map(ms);
    let events = query_c(
        ctx,
        r#"select "arm", "kind", count(*)::int8, count(distinct "visitor_id")::int8, sum("value_minor")::float8 from "rollout_ab_event" where "rollout_ab_event"."rollout_id" = $1 group by "rollout_ab_event"."arm", "rollout_ab_event"."kind""#,
        &[&rid],
    )
    .await?;
    let mut sessions: Vec<(String, i64)> = Vec::new();
    if let Some(st) = started {
        let rows = match ended {
            Some(en) => query_c(ctx, r#"select "rollout_ab_event"."arm", count(*)::int8 from "rollout_ab_event" inner join "marketing_session" on "marketing_session"."visitor_id" = "rollout_ab_event"."visitor_id" where ("rollout_ab_event"."rollout_id" = $1 and "rollout_ab_event"."kind" = 'exposure' and "marketing_session"."started_at" >= $2 and "marketing_session"."started_at" <= $3) group by "rollout_ab_event"."arm""#, &[&rid, &st, &en]).await?,
            None => query_c(ctx, r#"select "rollout_ab_event"."arm", count(*)::int8 from "rollout_ab_event" inner join "marketing_session" on "marketing_session"."visitor_id" = "rollout_ab_event"."visitor_id" where ("rollout_ab_event"."rollout_id" = $1 and "rollout_ab_event"."kind" = 'exposure' and "marketing_session"."started_at" >= $2) group by "rollout_ab_event"."arm""#, &[&rid, &st]).await?,
        };
        sessions = rows.iter().map(|r| (r.get(0), r.get(1))).collect();
    }
    let pick = |arm: &str, kind: &str| events.iter().find(|e| e.get::<_, String>(0) == arm && e.get::<_, String>(1) == kind);
    let result = |arm: &str| -> (V, f64, f64) {
        let visitors = pick(arm, "exposure").map(|e| e.get::<_, i64>(3)).unwrap_or(0) as f64;
        let purchases = pick(arm, "purchase");
        let buyers = purchases.map(|e| e.get::<_, i64>(3)).unwrap_or(0) as f64;
        let revenue = purchases.and_then(|e| e.get::<_, Option<f64>>(4)).unwrap_or(0.0);
        let adds = pick(arm, "add_to_cart").map(|e| e.get::<_, i64>(3)).unwrap_or(0) as f64;
        let v = V::obj()
            .set("visitors", num(visitors))
            .set("sessions", sessions.iter().find(|s| s.0 == arm).map(|s| s.1).unwrap_or(0))
            .set("addToCartRate", num(ab_rate(adds, visitors)))
            .set("orders", purchases.map(|e| e.get::<_, i64>(2)).unwrap_or(0))
            .set("conversionRate", num(ab_rate(buyers, visitors)))
            .set("revenueMinor", num(revenue))
            .set("revenuePerVisitorMinor", num(if visitors > 0.0 { (revenue / visitors + 0.5).floor() } else { 0.0 }))
            .build();
        (v, visitors, buyers)
    };
    let (c, cv, cb) = result("control");
    let (t, tv, tb) = result("treatment");
    let verdict = if cv < 100.0 || tv < 100.0 || cb + tb < 10.0 {
        V::obj().set("kind", "not_enough").build()
    } else {
        let (p1, p2) = (cb / cv, tb / tv);
        let pooled = (cb + tb) / (cv + tv);
        let se = (pooled * (1.0 - pooled) * (1.0 / cv + 1.0 / tv)).sqrt();
        let z = if se == 0.0 { 0.0 } else { (p2 - p1) / se };
        let size = z.abs();
        let conf = if size >= 2.576 { Some(99) } else if size >= 1.96 { Some(95) } else if size >= 1.645 { Some(90) } else { None };
        match conf {
            None => V::obj().set("kind", "no_difference").build(),
            Some(cf) => V::obj().set("kind", "ahead").set("arm", if z > 0.0 { "treatment" } else { "control" }).set("confidence", cf as i64).build(),
        }
    };
    Ok(V::obj().set("control", c).set("treatment", t).set("reached", num(cv + tv)).set("target", target).set("verdict", verdict).build())
}

// ---- Reference pickers (core metaobjects/references.ts referenceOptions) -------------------

fn opt_text(r: &tokio_postgres::Row, i: usize) -> Option<String> {
    r.get::<_, Option<String>>(i)
}

/// `select distinct on (product_id) ... order by product_id, position`: each product's first picture.
async fn first_images(ctx: &Ctx<'_>, ids: &[uuid::Uuid]) -> R<HashMap<uuid::Uuid, String>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    // rust-api-ok: the picker's products (at most 250)
    let rows = query_c(ctx, "select distinct on (pm.product_id) pm.product_id, m.url from product_media pm join media m on m.id = pm.media_id where pm.product_id = any($1) order by pm.product_id, pm.position", &[&ids]).await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

/// `metaobjects.references`.
pub async fn metaobject_references(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let kind = i.opt_enum("kind", &["product", "collection", "metaobject", "file", "page", "variant", "article"])?.ok_or_else(|| super::bad_input("kind"))?;
    let q = i.opt_str("query", 0, 200)?;
    let ids: Option<Vec<uuid::Uuid>> = match i.opt_arr("ids", 0, 250, super::input::uuid_item)? {
        Some(v) => Some(v.iter().map(|s| id(s)).collect::<R<Vec<_>>>()?),
        None => None,
    };
    let def = i.opt_uuid("definitionId")?.map(|d| id(&d)).transpose()?;
    if ids.as_ref().is_some_and(|v| v.is_empty()) {
        return Ok(V::A(vec![]));
    }
    let limit: i64 = ids.as_ref().map(|v| v.len() as i64).unwrap_or(20);
    // One more row than asked, to see a tie at the cut.
    let lim = limit + 1;
    let q = q.map(|s| super::input::js_trim(&s).to_string()).filter(|s| !s.is_empty());
    let like = q.as_ref().map(|q| format!("%{q}%"));
    let none: Vec<uuid::Uuid> = vec![];
    let has_ids = ids.is_some();
    let idv = ids.as_ref().unwrap_or(&none);
    let mut out = Vec::new();
    match kind.as_str() {
        "product" => {
            let rows = if has_ids {
                query_c(ctx, r#"select "id", "title", "handle", "status" from "product" where "product"."id" = any($1) order by "product"."title" asc limit $2"#, &[idv, &lim]).await?
            } else if let Some(l) = &like {
                query_c(ctx, r#"select "id", "title", "handle", "status" from "product" where ("product"."title" ilike $1 or "product"."handle" ilike $1) order by "product"."title" asc limit $2"#, &[l, &lim]).await?
            } else {
                query_c(ctx, r#"select "id", "title", "handle", "status" from "product" order by "product"."title" asc limit $1"#, &[&lim]).await?
            };
            ties(&rows.iter().map(|r| r.get::<_, String>(1)).collect::<Vec<_>>(), "products")?;
            let rows: Vec<_> = rows.into_iter().take(limit as usize).collect();
            let imgs = first_images(ctx, &rows.iter().map(|r| r.get::<_, uuid::Uuid>(0)).collect::<Vec<_>>()).await?;
            for r in &rows {
                let (handle, status): (String, String) = (r.get(2), r.get(3));
                let pid: uuid::Uuid = r.get(0);
                out.push(item(pid.to_string(), r.get::<_, String>(1), Some(if status == "active" { handle } else { format!("{handle} ({status})") }), imgs.get(&pid).cloned()));
            }
        }
        "variant" => {
            // rust-api-ok: capped by the picker limit below
            let sel = r#"select "variant"."id", "variant"."title", "variant"."sku", "product"."id", "product"."title", "variant"."position" from "variant" inner join "product" on "product"."id" = "variant"."product_id""#;
            let tail = r#"order by "product"."title" asc, "variant"."position" asc"#;
            let rows = if has_ids {
                query_c(ctx, &format!(r#"{sel} where "variant"."id" = any($1) {tail} limit $2"#), &[idv, &lim]).await?
            } else if let Some(l) = &like {
                query_c(ctx, &format!(r#"{sel} where ("variant"."archived_at" is null and ("product"."title" ilike $1 or "variant"."title" ilike $1 or "variant"."sku" ilike $1)) {tail} limit $2"#), &[l, &lim]).await?
            } else {
                query_c(ctx, &format!(r#"{sel} where "variant"."archived_at" is null {tail} limit $1"#), &[&lim]).await?
            };
            ties(&rows.iter().map(|r| (r.get::<_, String>(4), r.get::<_, i32>(5))).collect::<Vec<_>>(), "variants")?;
            let rows: Vec<_> = rows.into_iter().take(limit as usize).collect();
            let mut pids: Vec<uuid::Uuid> = Vec::new();
            for r in &rows {
                let p: uuid::Uuid = r.get(3);
                if !pids.contains(&p) {
                    pids.push(p);
                }
            }
            let imgs = first_images(ctx, &pids).await?;
            for r in &rows {
                let vid: uuid::Uuid = r.get(0);
                let pid: uuid::Uuid = r.get(3);
                let title = opt_text(r, 1).unwrap_or_else(|| "null".into());
                out.push(item(vid.to_string(), format!("{} · {}", r.get::<_, String>(4), title), opt_text(r, 2), imgs.get(&pid).cloned()));
            }
        }
        "file" => {
            // rust-api-ok: capped by the picker limit below
            let sel = r#"select "id", "url", "alt", "content_type", "created_at"::text from "media""#;
            let rows = if has_ids {
                query_c(ctx, &format!(r#"{sel} where ("media"."status" = 'ready' and "media"."id" = any($1)) order by "media"."created_at" desc limit $2"#), &[idv, &lim]).await?
            } else if let Some(l) = &like {
                query_c(ctx, &format!(r#"{sel} where ("media"."status" = 'ready' and "media"."alt" ilike $1) order by "media"."created_at" desc limit $2"#), &[l, &lim]).await?
            } else {
                query_c(ctx, &format!(r#"{sel} where "media"."status" = 'ready' order by "media"."created_at" desc limit $1"#), &[&lim]).await?
            };
            ties(&rows.iter().map(|r| r.get::<_, String>(4)).collect::<Vec<_>>(), "files")?;
            for r in rows.iter().take(limit as usize) {
                let mid: uuid::Uuid = r.get(0);
                let url: String = r.get(1);
                let alt = opt_text(r, 2).filter(|a| !a.is_empty());
                let ct = opt_text(r, 3);
                let label = alt.unwrap_or_else(|| url.rsplit('/').next().unwrap_or(&url).to_string());
                let img = match ct.as_deref() {
                    None | Some("") => Some(url.clone()),
                    Some(c) if c.starts_with("image/") => Some(url.clone()),
                    _ => None,
                };
                out.push(item(mid.to_string(), label, ct, img));
            }
        }
        "collection" => {
            // rust-api-ok: capped by the picker limit below
            let sel = r#"select "collection"."id", "collection"."title", "collection"."handle", "media"."url" from "collection" left join "media" on "media"."id" = "collection"."image_media_id""#;
            let tail = r#"order by "collection"."title" asc"#;
            let rows = if has_ids {
                query_c(ctx, &format!(r#"{sel} where "collection"."id" = any($1) {tail} limit $2"#), &[idv, &lim]).await?
            } else if let Some(l) = &like {
                query_c(ctx, &format!(r#"{sel} where "collection"."title" ilike $1 {tail} limit $2"#), &[l, &lim]).await?
            } else {
                query_c(ctx, &format!(r#"{sel} {tail} limit $1"#), &[&lim]).await?
            };
            ties(&rows.iter().map(|r| r.get::<_, String>(1)).collect::<Vec<_>>(), "collections")?;
            for r in rows.iter().take(limit as usize) {
                out.push(item(r.get::<_, uuid::Uuid>(0).to_string(), r.get::<_, String>(1), Some(r.get(2)), opt_text(r, 3)));
            }
        }
        "page" => {
            // rust-api-ok: capped by the picker limit below
            let sel = r#"select "id", "title", "handle" from "page""#;
            let tail = r#"order by "page"."title" asc"#;
            let rows = if has_ids {
                query_c(ctx, &format!(r#"{sel} where "page"."id" = any($1) {tail} limit $2"#), &[idv, &lim]).await?
            } else if let Some(l) = &like {
                query_c(ctx, &format!(r#"{sel} where ("page"."title" ilike $1 or "page"."handle" ilike $1) {tail} limit $2"#), &[l, &lim]).await?
            } else {
                query_c(ctx, &format!(r#"{sel} {tail} limit $1"#), &[&lim]).await?
            };
            ties(&rows.iter().map(|r| r.get::<_, String>(1)).collect::<Vec<_>>(), "pages")?;
            for r in rows.iter().take(limit as usize) {
                out.push(item(r.get::<_, uuid::Uuid>(0).to_string(), r.get::<_, String>(1), Some(format!("/pages/{}", r.get::<_, String>(2))), None));
            }
        }
        "article" => {
            // rust-api-ok: capped by the picker limit below
            let sel = r#"select "article"."id", "article"."title", "blog"."title", "media"."url", "article"."updated_at"::text from "article" inner join "blog" on "blog"."id" = "article"."blog_id" left join "media" on "media"."id" = "article"."image_media_id""#;
            let tail = r#"order by "article"."updated_at" desc"#;
            let rows = if has_ids {
                query_c(ctx, &format!(r#"{sel} where "article"."id" = any($1) {tail} limit $2"#), &[idv, &lim]).await?
            } else if let Some(l) = &like {
                query_c(ctx, &format!(r#"{sel} where "article"."title" ilike $1 {tail} limit $2"#), &[l, &lim]).await?
            } else {
                query_c(ctx, &format!(r#"{sel} {tail} limit $1"#), &[&lim]).await?
            };
            ties(&rows.iter().map(|r| r.get::<_, String>(4)).collect::<Vec<_>>(), "posts")?;
            for r in rows.iter().take(limit as usize) {
                out.push(item(r.get::<_, uuid::Uuid>(0).to_string(), r.get::<_, String>(1), Some(r.get(2)), opt_text(r, 3)));
            }
        }
        _ => {
            // metaobject entries
            let mut s = super::order_where::Sql::default();
            let mut w: Vec<String> = Vec::new();
            if has_ids {
                w.push(format!(r#""metaobject"."id" = any({})"#, s.p(idv.clone())));
            }
            if let Some(d) = def {
                w.push(format!(r#""metaobject"."definition_id" = {}"#, s.p(d)));
            }
            if let (false, Some(l)) = (has_ids, &like) {
                let (a, b) = (s.p(l.clone()), s.p(l.clone()));
                w.push(format!(r#"("metaobject"."handle" ilike {a} or "metaobject"."fields"::text ilike {b})"#));
            }
            let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
            let l = s.p(lim);
            let sql = format!(
                // rust-api-ok: capped by the picker's limit
                r#"select "metaobject"."id", "metaobject"."handle", "metaobject"."fields", "metaobject_definition"."display_name_key", "metaobject_definition"."name", "metaobject"."updated_at"::text from "metaobject" inner join "metaobject_definition" on "metaobject_definition"."id" = "metaobject"."definition_id"{wh} order by "metaobject"."updated_at" desc limit {l}"#
            );
            let rows = query_c(ctx, &sql, &s.refs()).await?;
            ties(&rows.iter().map(|r| r.get::<_, String>(5)).collect::<Vec<_>>(), "entries")?;
            for r in rows.iter().take(limit as usize) {
                let fields: Value = r.get::<_, Option<Value>>(2).unwrap_or(Value::Null);
                let key: Option<String> = r.get(3);
                let handle: String = r.get(1);
                let label = super::kit_batch3::entry_display_name(key.as_deref(), &fields, &handle).ok_or_else(|| hand_back("a number JS prints differently"))?;
                out.push(item(r.get::<_, uuid::Uuid>(0).to_string(), label, Some(r.get(4)), None));
            }
        }
    }
    Ok(V::A(out))
}

fn item(id: String, label: String, detail: Option<String>, image: Option<String>) -> V {
    V::obj().set("id", id).set("label", label).set("detail", detail).set("imageUrl", image).build()
}

// ---- GST invoices: next numbers and Queue figures (plugin-gst-invoices) -----------------------

/// `loadSettings` for a store that saved its settings; none saved (defaults from the store
/// row) hands back.
async fn invoice_settings(ctx: &Ctx<'_>) -> R<Value> {
    let store = &ctx.scope.member.store_id;
    let Some(row) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[store]).await? else {
        return Err(hand_back("no saved invoice settings: defaults come from the store row"));
    };
    let raw: Value = row.get::<_, Option<Value>>(0).filter(|v| !v.is_null()).unwrap_or(json!({}));
    super::zparse::parse_or(zprog!("invoice_settings"), &raw, &json!({})).map_err(hand_back)
}

/// `Gst` input (`z.uuid().nullable().optional()` in an optional object): None = undefined.
pub(super) fn gst_input(i: &In) -> R<Option<Option<String>>> {
    match i.raw() {
        Value::Null => return Ok(None),
        Value::Object(_) => {}
        _ => return Err(super::bad_input("not an object")),
    }
    Ok(match i.raw().get("gstRegistrationId") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(_) => Some(i.opt_uuid("gstRegistrationId")?),
    })
}

/// `gstScope` (`registrationScope`): the picked GSTIN or NOT_FOUND; the default when none picked.
pub(super) async fn gst_scope(ctx: &Ctx<'_>, picked: &Option<Option<String>>) -> R<Option<uuid::Uuid>> {
    match picked {
        Some(None) => Ok(None),
        Some(Some(g)) => {
            let gid = id(g)?;
            match query_opt_c(ctx, r#"select "id" from "gst_registration" where "gst_registration"."id" = $1"#, &[&gid]).await? {
                Some(r) => Ok(Some(r.get(0))),
                None => Err(kit::not_found("GST number not found")),
            }
        }
        None => {
            let rows = query_c(ctx, r#"select "id" from "gst_registration" where "gst_registration"."is_default" = true"#, &[]).await?;
            if rows.len() > 1 {
                return Err(hand_back("two default GST registrations"));
            }
            Ok(rows.first().map(|r| r.get(0)))
        }
    }
}

/// `documentIssuer(gst)` reduced to what `gstToken` reads: (invoicePrefix, stateCode).
async fn issuer_token_parts(ctx: &Ctx<'_>, gst: Option<uuid::Uuid>) -> R<Option<(Option<String>, Option<String>)>> {
    let Some(g) = gst else { return Ok(None) };
    // rust-api-ok: one registration by id or the default
    let sel = r#"select "gst_registration"."gstin", "gst_registration"."invoice_prefix" from "gst_registration" inner join "business" on "business"."id" = "gst_registration"."business_id""#;
    let mut row = query_opt_c(ctx, &format!(r#"{sel} where "gst_registration"."id" = $1"#), &[&g]).await?;
    if row.is_none() {
        let rows = query_c(ctx, &format!(r#"{sel} where "gst_registration"."is_default" = true"#), &[]).await?;
        if rows.len() > 1 {
            return Err(hand_back("two default GST registrations"));
        }
        row = rows.into_iter().next();
    }
    Ok(row.map(|r| {
        let gstin: String = r.get(0);
        let state = konst!("gst_state_by_code").get(gstin.get(..2).unwrap_or("")).and_then(Value::as_str).map(String::from);
        (r.get(1), state)
    }))
}

/// `gstToken(issuer, settings)`.
fn gst_token(issuer: &Option<(Option<String>, Option<String>)>, settings: &Value) -> String {
    let (prefix, state) = issuer.clone().unwrap_or((None, None));
    let place = || {
        let code = settings.pointer("/seller/stateCode").and_then(Value::as_str).map(|s| super::input::js_trim(s).to_uppercase()).unwrap_or_default();
        let by = konst!("gst_state_by_code");
        let known = !code.is_empty() && by.as_object().is_some_and(|o| o.values().any(|v| v.as_str() == Some(code.as_str()))) && konst!("indian_state_names").get(&code).is_some();
        known.then_some(code)
    };
    prefix.filter(|p| !p.is_empty()).or(state.filter(|s| !s.is_empty())).or_else(place).unwrap_or_default().to_uppercase()
}

/// `financialYear(at)`: (startYear, "26-27").
fn financial_year(at: DateTime<Utc>) -> (i32, String) {
    use chrono::Datelike;
    let ist = at + Duration::minutes(330);
    let start = if ist.month() >= 4 { ist.year() } else { ist.year() - 1 };
    (start, format!("{:02}-{:02}", start.rem_euclid(100), (start + 1).rem_euclid(100)))
}

/// `formatSeriesNumber(series, fy, seq, gst)`.
fn format_series(series: &Value, fy_label: &str, seq: i64, gst: &str) -> R<String> {
    let pattern = series["pattern"].as_str().ok_or_else(|| hand_back("series pattern"))?;
    let pad = series["pad"].as_u64().ok_or_else(|| hand_back("series pad"))? as usize;
    let with_year = pattern.replacen("{FY}", fy_label, 1);
    let prefix = if gst.is_empty() {
        regex::Regex::new(r"\{GST\}[/-]?|[/-]\{GST\}$").expect("gst re").replacen(&with_year, 1, "").to_string()
    } else {
        with_year.replacen("{GST}", gst, 1)
    };
    Ok(format!("{prefix}{seq:0>pad$}"))
}

/// `peekNext`.
async fn peek_next(ctx: &Ctx<'_>, gst: Option<uuid::Uuid>, series: &str, fy: i32) -> R<i64> {
    let row = match gst {
        Some(g) => query_opt_c(ctx, r#"select "next"::int8 from "invoice_sequence" where ("invoice_sequence"."gst_registration_id" = $1 and "invoice_sequence"."series_id" = $2 and "invoice_sequence"."fy_start_year" = $3)"#, &[&g, &series, &fy]).await?,
        None => query_opt_c(ctx, r#"select "next"::int8 from "invoice_sequence" where ("invoice_sequence"."gst_registration_id" is null and "invoice_sequence"."series_id" = $1 and "invoice_sequence"."fy_start_year" = $2)"#, &[&series, &fy]).await?,
    };
    Ok(row.map(|r| r.get(0)).unwrap_or(1))
}

/// `counterYear(series, fy)`.
fn counter_year(series: &Value, fy: i32) -> i32 {
    if series.get("resetEachYear") == Some(&Value::Bool(false)) {
        0
    } else {
        fy
    }
}

/// `gstInvoices.seriesNext` (`nextNumbers`).
pub async fn gst_series_next(ctx: &Ctx<'_>, i: In) -> R<V> {
    let picked = gst_input(&i)?;
    super::kit_batch4::gst_required(ctx).await?;
    let settings = invoice_settings(ctx).await?;
    let gst = gst_scope(ctx, &picked).await?;
    let (fy, label) = financial_year(Utc::now());
    let issuer = issuer_token_parts(ctx, gst).await?;
    let token = gst_token(&issuer, &settings);
    let mut out: Vec<(String, V)> = Vec::new();
    for s in settings["series"].as_array().into_iter().flatten() {
        let sid = s["id"].as_str().ok_or_else(|| hand_back("series id"))?;
        if !sid.is_empty() && sid.bytes().all(|b| b.is_ascii_digit()) && (sid == "0" || !sid.starts_with('0')) {
            return Err(hand_back("a numeric series id (JS puts it first)"));
        }
        let next = peek_next(ctx, gst, sid, counter_year(s, fy)).await?;
        let v = V::S(format_series(s, &label, next, &token)?);
        match out.iter_mut().find(|(k, _)| k == sid) {
            Some(e) => e.1 = v,
            None => out.push((sid.to_string(), v)),
        }
    }
    Ok(V::O(out))
}

/// `gstInvoices.queue.stats` (`queueStats`).
pub async fn gst_queue_stats(ctx: &Ctx<'_>, i: In) -> R<V> {
    let picked = gst_input(&i)?;
    super::kit_batch4::gst_required(ctx).await?;
    let number_gst = gst_scope(ctx, &picked).await?;
    let now = ms(Utc::now());
    // periodRange(periodOf(now)): this IST month as instants.
    let ist = now + Duration::minutes(330);
    use chrono::{Datelike, TimeZone};
    let month_start = |y: i32, m: u32| -> DateTime<Utc> {
        let (y, m) = if m > 12 { (y + 1, m - 12) } else { (y, m) };
        Utc.with_ymd_and_hms(y, m, 1, 0, 0, 0).single().unwrap_or(now) - Duration::minutes(330)
    };
    let from = month_start(ist.year(), ist.month());
    let to = month_start(ist.year(), ist.month() + 1);
    let mut s = super::order_where::Sql::default();
    let (f, t) = (s.p(from), s.p(to));
    let filter = match &picked {
        None => String::new(),
        Some(None) => r#" and "invoice"."gst_registration_id" is null"#.to_string(),
        Some(Some(g)) => format!(r#" and "invoice"."gst_registration_id" = {}"#, s.p(id(g)?)),
    };
    let sql = format!(
        // rust-api-ok: the GSTIN filter is a fixed clause with a bound param
        r#"select count(*) filter (where "invoice"."kind" = 'tax_invoice')::int8, coalesce(sum("invoice"."taxable_paise") filter (where "invoice"."kind" = 'tax_invoice'), 0)::int8, count(*) filter (where "invoice"."kind" = 'credit_note')::int8, coalesce(sum(abs("invoice"."total_paise")) filter (where "invoice"."kind" = 'credit_note'), 0)::int8 from "invoice" where "invoice"."status" = 'issued' and "invoice"."invoice_date" >= {f} and "invoice"."invoice_date" < {t}{filter}"#
    );
    let c = query_opt_c(ctx, &sql, &s.refs()).await?.ok_or_else(|| hand_back("no counts"))?;
    let settings = invoice_settings(ctx).await?;
    let series = settings["series"].as_array().into_iter().flatten().find(|x| x["kind"] == "tax_invoice" && x["rule"] != "export" && x["rule"] != "b2b");
    let next = match series {
        None => V::Null,
        Some(sr) => {
            let (fy, label) = financial_year(now);
            let issuer = issuer_token_parts(ctx, number_gst).await?;
            let sid = sr["id"].as_str().ok_or_else(|| hand_back("series id"))?;
            let seq = peek_next(ctx, number_gst, sid, counter_year(sr, fy)).await?;
            let resets = if sr.get("resetEachYear") == Some(&Value::Bool(false)) { V::Null } else { V::Date(month_start(fy + 1, 4)) };
            V::obj().set("number", format_series(sr, &label, seq, &gst_token(&issuer, &settings))?).set("resetsAt", resets).build()
        }
    };
    Ok(V::obj()
        .set("issued", V::obj().set("count", c.get::<_, i64>(0)).set("taxablePaise", c.get::<_, i64>(1)).build())
        .set("creditNotes", V::obj().set("count", c.get::<_, i64>(2)).set("totalPaise", c.get::<_, i64>(3)).build())
        .set("next", next)
        .build())
}

// ---- Search & discovery Overview (core discovery/overview.ts) ----------------------------------

const FUNNEL_SQL: &str = r#"with s as (
      select e.session_key, e.created_at from discovery_event e
      where e.kind = 'search' and e.created_at >= $1::text::timestamptz and e.created_at < $2::text::timestamptz
    ), c as (
      select s.session_key, (
        select min(x.created_at) from discovery_event x
        where x.session_key = s.session_key and x.kind = 'click' and x.source = 'search'
          and x.created_at >= s.created_at and x.created_at <= s.created_at + interval '30 minutes'
      ) as clicked_at
      from s
    ), a as (
      select c.session_key, c.clicked_at, case when c.clicked_at is null then null else (
        select min(x.created_at) from discovery_event x
        where x.session_key = c.session_key and x.kind = 'add' and x.source = 'search'
          and x.created_at >= c.clicked_at and x.created_at <= c.clicked_at + interval '30 minutes'
      ) end as added_at
      from c
    ), k as (
      select a.session_key, a.clicked_at, a.added_at, a.added_at is not null and exists (
        select 1 from discovery_event x
        where x.session_key = a.session_key and x.kind = 'checkout'
          and x.created_at >= a.added_at and x.created_at <= a.added_at + interval '30 minutes'
      ) as ordered
      from a
    )
    select count(distinct session_key)::int8 as sessions,
      count(distinct session_key) filter (where clicked_at is not null)::int8 as clicked,
      count(distinct session_key) filter (where added_at is not null)::int8 as added,
      count(distinct session_key) filter (where ordered)::int8 as checked_out
    from k"#;

async fn funnel(ctx: &Ctx<'_>, from: &str, to: &str) -> R<V> {
    let r = query_opt_c(ctx, FUNNEL_SQL, &[&from, &to]).await?;
    let g = |i: usize| r.as_ref().map(|r| r.get::<_, i64>(i)).unwrap_or(0);
    Ok(V::obj().set("sessions", g(0)).set("clicked", g(1)).set("added", g(2)).set("checkedOut", g(3)).build())
}

/// `search.overview`.
pub async fn search_overview(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let days = i.opt_int("days", i64::MIN / 2, i64::MAX / 2)?.unwrap_or(30);
    if ![7, 30, 90].contains(&days) {
        return Err(super::bad_input("days"));
    }
    kit::require_app(ctx, "search", "Install the Search & discovery app first").await?;
    let now = ms(Utc::now());
    let from = now - Duration::days(days);
    let before = now - Duration::days(2 * days);
    let (n, f, b) = (iso(&now), iso(&from), iso(&before));
    let current = funnel(ctx, &f, &n).await?;
    let previous = funnel(ctx, &b, &f).await?;
    // rust-api-ok: the most searched 500, as TS reads them
    let rows = query_c(
        ctx,
        r#"with s as (
      select e.query, e.session_key, e.created_at, e.results from discovery_event e
      where e.kind = 'search' and e.query is not null
        and e.created_at >= $1::text::timestamptz and e.created_at < $2::text::timestamptz
    ), x as (
      select s.*, exists (
        select 1 from discovery_event c
        where c.session_key = s.session_key and c.kind = 'click' and c.source = 'search'
          and c.created_at >= s.created_at and c.created_at <= s.created_at + interval '30 minutes'
      ) as clicked
      from s
    )
    select query, count(*)::int8 as searches, count(distinct session_key)::int8 as sessions,
      ((array_agg(results order by created_at desc))[1])::float8 as results,
      count(distinct session_key) filter (where clicked)::int8 as clicked_sessions
    from x
    group by query
    order by searches desc, query
    limit 500"#,
        &[&f, &n],
    )
    .await?;
    let stats: Vec<(V, f64, i64)> = rows
        .iter()
        .map(|r| {
            let results = r.get::<_, Option<f64>>(3).unwrap_or(0.0);
            let clicked: i64 = r.get(4);
            (
                V::obj().set("query", r.get::<_, String>(0)).set("searches", r.get::<_, i64>(1)).set("sessions", r.get::<_, i64>(2)).set("results", num(results)).set("clickedSessions", clicked).build(),
                results,
                clicked,
            )
        })
        .collect();
    let top: Vec<V> = stats.iter().take(20).map(|s| s.0.clone()).collect();
    let no_results: Vec<V> = stats.iter().filter(|s| s.1 == 0.0).take(20).map(|s| s.0.clone()).collect();
    let no_clicks: Vec<V> = stats.iter().filter(|s| s.1 > 0.0 && s.2 == 0).take(20).map(|s| s.0.clone()).collect();
    let recs = query_c(
        ctx,
        r#"select source, count(*) filter (where kind = 'impression')::int8, count(*) filter (where kind = 'click')::int8, count(*) filter (where kind = 'add')::int8 from discovery_event where source in ('related', 'complementary') and created_at >= $1::text::timestamptz and created_at < $2::text::timestamptz group by source"#,
        &[&f, &n],
    )
    .await?;
    let rec = |intent: &str| {
        let r = recs.iter().find(|r| r.get::<_, Option<String>>(0).as_deref() == Some(intent));
        let g = |i: usize| r.map(|r| r.get::<_, i64>(i)).unwrap_or(0);
        V::obj().set("intent", intent).set("impressions", g(1)).set("clicks", g(2)).set("adds", g(3)).build()
    };
    Ok(V::obj()
        .set("days", days)
        .set("funnel", current)
        .set("previous", previous)
        .set("topSearches", V::A(top))
        .set("noResults", V::A(no_results))
        .set("noClicks", V::A(no_clicks))
        .set("recommendations", V::A(vec![rec("related"), rec("complementary")]))
        .build())
}

// ---- Cart drawer analytics (core cart-upsell/analytics.ts) -----------------------------------

const CART_SOURCES: [&str; 7] = ["drawer", "upsell", "gift", "addon", "bundle", "quantity_break", "post_purchase"];

#[derive(Clone, Default)]
struct Funnel {
    opens: f64,
    views: f64,
    adds: f64,
    orders: f64,
    revenue: f64,
}
impl Funnel {
    fn v(&self) -> V {
        V::obj().set("opens", num(self.opens)).set("upsellViews", num(self.views)).set("adds", num(self.adds)).set("orders", num(self.orders)).set("revenuePaise", num(self.revenue)).build()
    }
}

struct DayRow {
    day: String,
    opens: f64,
    adds: f64,
    revenue: f64,
    addon: f64,
    orders: f64,
}
struct SourceRow {
    source: &'static str,
    adds: f64,
    orders: f64,
    revenue: f64,
}
struct Period {
    total: Funnel,
    a: Funnel,
    b: Funnel,
    sources: Vec<SourceRow>,
    days: Vec<DayRow>,
}

/// `periodDays(from, to)`: every IST day from `from` to `to`, inclusive.
fn period_days(from: DateTime<Utc>, to: DateTime<Utc>) -> Vec<String> {
    let ist = |d: DateTime<Utc>| (d + Duration::minutes(330)).format("%Y-%m-%d").to_string();
    let last = ist(to);
    let mut out: Vec<String> = Vec::new();
    let mut t = from;
    for _ in 0..400 {
        let d = ist(t);
        if !out.contains(&d) {
            out.push(d.clone());
        }
        if d >= last {
            break;
        }
        t += Duration::days(1);
    }
    out
}

/// `Number(v ?? 0)`, finite or 0.
fn jsn(v: Option<f64>) -> f64 {
    v.filter(|x| x.is_finite()).unwrap_or(0.0)
}

async fn cart_period(ctx: &Ctx<'_>, from: DateTime<Utc>, to: DateTime<Utc>, carts: &Option<Vec<String>>) -> R<Period> {
    let sid = ctx.scope.member.store_id;
    let (start, end) = (iso(&from), iso(&to));
    // rust-api-ok: grouped by cart, arm, kind, source and day
    let events = query_c(
        ctx,
        r#"select e.drawer_id::text as drawer_id, e.arm, e.kind, e.source, to_char(e.created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day, count(*)::float8 as c
    from cart_upsell_event e
    where e.store_id = $1 and e.created_at >= $2::text::timestamptz and e.created_at < $3::text::timestamptz
    group by 1, 2, 3, 4, 5"#,
        &[&sid, &start, &end],
    )
    .await?;
    // rust-api-ok: grouped by cart, arm, source and day
    let revenue = query_c(
        ctx,
        r#"with adds as (
      select e.drawer_id, e.arm, e.source, e.cart_id, e.variant_id, sum(e.quantity) as qty,
        min(e.created_at) as at
      from cart_upsell_event e
      where e.store_id = $1 and e.kind = 'add' and e.cart_id is not null
        and e.created_at >= $2::text::timestamptz and e.created_at < $3::text::timestamptz
      group by 1, 2, 3, 4, 5
    ), matched as (
      select a.drawer_id, a.arm, a.source, o.id as order_id, a.at,
        least(sum(l.quantity), max(a.qty)) * max(l.unit_price_paise) as revenue
      from adds a
      join "order" o on o.cart_id = a.cart_id and o.store_id = $1
        and o.status in ('open', 'completed') and not o.is_test
      join order_line l on l.order_id = o.id and l.variant_id = a.variant_id
      group by a.drawer_id, a.arm, a.source, o.id, a.at, a.variant_id
      union all
      select e.drawer_id, e.arm, e.source, e.order_id, e.created_at, e.amount_paise
      from cart_upsell_event e
      join "order" o on o.id = e.order_id and o.status in ('open', 'completed') and not o.is_test
      where e.store_id = $1 and e.kind = 'post_purchase_add'
        and e.created_at >= $2::text::timestamptz and e.created_at < $3::text::timestamptz
    )
    select drawer_id::text as drawer_id, arm, source,
      to_char(at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day,
      count(distinct order_id)::float8 as orders, sum(revenue)::float8 as revenue,
      array_agg(distinct order_id::text) as order_ids
    from matched group by 1, 2, 3, 4"#,
        &[&sid, &start, &end],
    )
    .await?;
    let keep = |d: Option<String>| match carts.as_ref().filter(|c| !c.is_empty()) {
        None => true,
        Some(c) => d.is_some_and(|d| c.contains(&d)),
    };
    let mut p = Period {
        total: Funnel::default(),
        a: Funnel::default(),
        b: Funnel::default(),
        sources: CART_SOURCES.iter().map(|s| SourceRow { source: s, adds: 0.0, orders: 0.0, revenue: 0.0 }).collect(),
        days: period_days(from, to - Duration::milliseconds(1)).into_iter().map(|day| DayRow { day, opens: 0.0, adds: 0.0, revenue: 0.0, addon: 0.0, orders: 0.0 }).collect(),
    };
    for e in events.iter().filter(|e| keep(e.get(0))) {
        let is_b = e.get::<_, Option<String>>(1).as_deref() == Some("b");
        let kind: String = e.get(2);
        let source: Option<String> = e.get(3);
        let day: String = e.get(4);
        let c = jsn(e.get(5));
        let arm = if is_b { &mut p.b } else { &mut p.a };
        let di = p.days.iter().position(|d| d.day == day);
        if kind == "drawer_open" {
            arm.opens += c;
            p.total.opens += c;
            if let Some(i) = di {
                p.days[i].opens += c;
            }
        } else if kind == "upsell_view" {
            arm.views += c;
            p.total.views += c;
        } else {
            arm.adds += c;
            p.total.adds += c;
            if let Some(i) = di {
                p.days[i].adds += c;
            }
            if let Some(s) = source.and_then(|s| p.sources.iter_mut().find(|x| x.source == s)) {
                s.adds += c;
            }
        }
    }
    let mut all: HashSet<String> = HashSet::new();
    let (mut oa, mut ob): (HashSet<String>, HashSet<String>) = (HashSet::new(), HashSet::new());
    let mut by_day: Vec<(String, HashSet<String>)> = Vec::new();
    for r in revenue.iter().filter(|r| keep(r.get(0))) {
        let is_b = r.get::<_, Option<String>>(1).as_deref() == Some("b");
        let source: Option<String> = r.get(2);
        let day: String = r.get(3);
        let paise = jsn(r.get(5));
        let arm = if is_b { &mut p.b } else { &mut p.a };
        arm.revenue += paise;
        p.total.revenue += paise;
        if let Some(d) = p.days.iter_mut().find(|d| d.day == day) {
            d.revenue += paise;
            if source.as_deref() == Some("addon") {
                d.addon += paise;
            }
        }
        if let Some(s) = source.and_then(|s| p.sources.iter_mut().find(|x| x.source == s)) {
            s.orders += jsn(r.get(4));
            s.revenue += paise;
        }
        let ids: Vec<String> = r.get::<_, Option<Vec<Option<String>>>>(6).unwrap_or_default().into_iter().map(|x| x.unwrap_or_else(|| "null".into())).collect();
        let seen = match by_day.iter_mut().find(|(d, _)| *d == day) {
            Some(e) => &mut e.1,
            None => {
                by_day.push((day.clone(), HashSet::new()));
                &mut by_day.last_mut().expect("pushed").1
            }
        };
        for x in ids {
            all.insert(x.clone());
            if is_b { ob.insert(x.clone()) } else { oa.insert(x.clone()) };
            seen.insert(x);
        }
    }
    for (d, ids) in by_day {
        if let Some(row) = p.days.iter_mut().find(|r| r.day == d) {
            row.orders = ids.len() as f64;
        }
    }
    p.total.orders = all.len() as f64;
    p.a.orders = oa.len() as f64;
    p.b.orders = ob.len() as f64;
    Ok(p)
}

impl Period {
    fn v(&self) -> V {
        V::obj()
            .set("total", self.total.v())
            .set("byArm", V::obj().set("a", self.a.v()).set("b", self.b.v()).build())
            .set(
                "bySource",
                V::A(self.sources.iter().filter(|s| s.adds > 0.0 || s.revenue > 0.0).map(|s| V::obj().set("source", s.source).set("adds", num(s.adds)).set("orders", num(s.orders)).set("revenuePaise", num(s.revenue)).build()).collect()),
            )
            .set(
                "days",
                V::A(
                    self.days
                        .iter()
                        .map(|d| V::obj().set("day", d.day.clone()).set("opens", num(d.opens)).set("adds", num(d.adds)).set("revenuePaise", num(d.revenue)).set("addonRevenuePaise", num(d.addon)).set("orders", num(d.orders)).build())
                        .collect(),
                ),
            )
            .build()
    }
}

/// The analytics' `Range` input (z.coerce.date + the one-year refine): (from, to, compare, carts).
pub(super) fn cart_range(i: &In) -> R<(DateTime<Utc>, DateTime<Utc>, Option<DateTime<Utc>>, Option<DateTime<Utc>>, Option<Vec<String>>)> {
    i.object(false)?;
    let from = super::kit_batch8::coerce_date(i, "from")?;
    let to = super::kit_batch8::coerce_date(i, "to")?;
    let opt = |k: &str| match i.raw().get(k) {
        None => Ok(None),
        Some(Value::Null) => Err(hand_back("null date: z.coerce.date() reads it as 1970")),
        Some(_) => super::kit_batch8::coerce_date(i, k).map(Some),
    };
    let cf = opt("compareFrom")?;
    let ct = opt("compareTo")?;
    let carts = i.opt_arr("cartIds", 0, 20, super::input::uuid_item)?;
    if !(to > from && (to - from).num_milliseconds() <= 366 * 86_400_000) {
        return Err(hand_back("refine: Pick a period of up to a year (TS answers)"));
    }
    Ok((from, to, cf, ct, carts))
}

async fn cart_analytics_periods(ctx: &Ctx<'_>, i: &In) -> R<(Period, Period)> {
    let (from, to, cf, ct, carts) = cart_range(i)?;
    if !kit::installed(ctx).await?.iter().any(|a| a == "cart-upsell") {
        return Err(precondition("Install the Cart drawer app first"));
    }
    let span = to - from;
    let compare_to = ct.unwrap_or(from);
    let compare_from = cf.unwrap_or(compare_to - span);
    let current = cart_period(ctx, from, to, &carts).await?;
    let previous = cart_period(ctx, compare_from, compare_to, &carts).await?;
    Ok((current, previous))
}

/// `cartUpsellCsv(current)` for `cartUpsell.analyticsCsv` (wave-upsell): the days, a blank
/// line, then the sources, rupees with two decimals.
pub(super) async fn cart_upsell_csv(ctx: &Ctx<'_>, i: &In) -> R<String> {
    let (c, _) = cart_analytics_periods(ctx, i).await?;
    let cell = |s: String| if s.contains('"') || s.contains(',') || s.contains('\n') { format!("\"{}\"", s.replace('"', "\"\"")) } else { s };
    let mut rows: Vec<Vec<String>> = vec![vec!["Date".into(), "Drawer opens".into(), "Adds".into(), "Added revenue (INR)".into()]];
    for d in &c.days {
        rows.push(vec![d.day.clone(), format!("{}", d.opens), format!("{}", d.adds), format!("{:.2}", d.revenue / 100.0)]);
    }
    rows.push(vec![]);
    rows.push(vec!["Source".into(), "Adds".into(), "Orders".into(), "Added revenue (INR)".into()]);
    for s in c.sources.iter().filter(|s| s.adds > 0.0 || s.revenue > 0.0) {
        rows.push(vec![s.source.to_string(), format!("{}", s.adds), format!("{}", s.orders), format!("{:.2}", s.revenue / 100.0)]);
    }
    let lines: Vec<String> = rows.into_iter().map(|r| r.into_iter().map(cell).collect::<Vec<_>>().join(",")).collect();
    Ok(format!("{}\n", lines.join("\n")))
}

/// `cartUpsellCartStats(ctx, { from, to })` (wave-upsell): each cart with events in the period,
/// its opens, orders and added revenue (the period folded for that cart alone).
pub(super) async fn cart_upsell_cart_stats(ctx: &Ctx<'_>, from: DateTime<Utc>, to: DateTime<Utc>) -> R<V> {
    let ids: Vec<String> = query_c(
        ctx,
        r#"select distinct e.drawer_id::text from cart_upsell_event e where e.store_id = $1 and e.drawer_id is not null and e.created_at >= $2 and e.created_at < $3"#,
        &[&ctx.scope.member.store_id, &from, &to],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    let mut out = V::obj();
    for id in ids {
        let p = cart_period(ctx, from, to, &Some(vec![id.clone()])).await?;
        out = out.set(&id, V::obj().set("opens", num(p.total.opens)).set("orders", num(p.total.orders)).set("revenuePaise", num(p.total.revenue)).build());
    }
    Ok(out.build())
}

/// `cartUpsell.analytics`.
pub async fn cart_upsell_analytics(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (c, p) = cart_analytics_periods(ctx, &i).await?;
    Ok(V::obj().set("current", c.v()).set("previous", p.v()).build())
}

// ---- Back in stock Overview (plugin-back-in-stock analytics.ts, quota.ts) --------------------

/// `Number(env)` for the free quota: unset (NaN) → the default; anything not a plain decimal
/// hands back (JS reads hex and other forms).
fn env_quota(name: &str, default: f64) -> R<f64> {
    let Ok(raw) = std::env::var(name) else { return Ok(default) };
    let t = super::input::js_trim(&raw);
    if t.is_empty() {
        return Ok(0.0);
    }
    let re = regex::Regex::new(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$").expect("num");
    if !re.is_match(t) {
        return Err(hand_back(format!("{name}: a number JS may read differently")));
    }
    let n: f64 = t.parse().map_err(|_| hand_back("quota"))?;
    Ok(if n.is_finite() && n >= 0.0 { n } else { default })
}

async fn bis_totals(ctx: &Ctx<'_>, from: &DateTime<Utc>, to: &DateTime<Utc>) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let c = query_opt_c(
        ctx,
        r#"select count(*) filter (where "created_at" >= $2 and "created_at" < $3)::int8, count(*) filter (where "notified_at" >= $2 and "notified_at" < $3)::int8 from "back_in_stock_signup" where "back_in_stock_signup"."store_id" = $1"#,
        &[&sid, from, to],
    )
    .await?;
    let o = query_opt_c(
        ctx,
        r#"select count(*)::int8 as orders, coalesce(sum(t.total_paise), 0)::int8 as revenue
    from (
      select distinct o.id, o.total_paise
      from back_in_stock_signup s
      join "order" o on o.store_id = s.store_id
        and s.email is not null and lower(o.email) = s.email
        and o.placed_at >= s.notified_at
        and o.placed_at < s.notified_at + make_interval(days => 14)
        and o.status not in ('cancelled', 'draft')
      join order_line l on l.order_id = o.id and l.variant_id = s.variant_id
      where s.store_id = $1
        and s.notified_at is not null
        and o.placed_at >= $2 and o.placed_at < $3
    ) t"#,
        &[&sid, from, to],
    )
    .await?;
    let g = |r: &Option<tokio_postgres::Row>, i: usize| r.as_ref().map(|r| r.get::<_, i64>(i)).unwrap_or(0);
    Ok(V::obj().set("newSignups", g(&c, 0)).set("notified", g(&c, 1)).set("orders", g(&o, 0)).set("revenuePaise", g(&o, 1)).build())
}

/// `backInStock.overview`.
pub async fn back_in_stock_overview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (from, to) = match i.raw() {
        Value::Null => (None, None),
        Value::Object(_) => (Some(super::kit_batch8::coerce_date(&i, "from")?), Some(super::kit_batch8::coerce_date(&i, "to")?)),
        _ => return Err(super::bad_input("not an object")),
    };
    kit::require_app(ctx, "back-in-stock", "Install the Back in stock app first").await?;
    let sid = ctx.scope.member.store_id;
    let now = ms(Utc::now());
    let to = to.unwrap_or(now);
    let from = from.unwrap_or(to - Duration::days(30));
    let srow = query_opt_c(ctx, r#"select "settings" from "back_in_stock_settings" where "back_in_stock_settings"."store_id" = $1"#, &[&sid]).await?;
    let raw: Value = srow.and_then(|r| r.get::<_, Option<Value>>(0)).filter(|v| !v.is_null()).unwrap_or(json!({}));
    let settings = super::zparse::parse_or(zprog!("back_in_stock_settings"), &raw, &json!({})).map_err(hand_back)?;
    let unlimited = settings.get("unlimited").cloned().unwrap_or(Value::Null);
    let email_q = env_quota("BACK_IN_STOCK_FREE_EMAIL_QUOTA", 1000.0)?;
    let wa_q = env_quota("BACK_IN_STOCK_FREE_WHATSAPP_QUOTA", 0.0)?;
    let period = now.format("%Y-%m").to_string();
    let sent = |ch: &'static str| async move {
        R::<i64>::Ok(
            query_opt_c(ctx, r#"select "sent"::int8 from "back_in_stock_usage" where ("back_in_stock_usage"."store_id" = $1 and "back_in_stock_usage"."period" = $2 and "back_in_stock_usage"."channel" = $3)"#, &[&sid, &now.format("%Y-%m").to_string(), &ch])
                .await?
                .map(|r| r.get(0))
                .unwrap_or(0),
        )
    };
    let (es, ws) = (sent("email").await?, sent("whatsapp").await?);
    let usage = V::obj()
        .set("period", period)
        .set("email", V::obj().set("sent", es).set("quota", num(email_q)).set("unlimited", V::J(unlimited.clone())).build())
        .set("whatsapp", V::obj().set("sent", ws).set("quota", num(wa_q)).set("unlimited", V::J(unlimited)).build())
        .build();
    let waiting: i64 = query_opt_c(ctx, r#"select count(*)::int8 from "back_in_stock_signup" where ("back_in_stock_signup"."store_id" = $1 and "back_in_stock_signup"."status" in ('confirmed', 'pending_confirmation'))"#, &[&sid]).await?.map(|r| r.get(0)).unwrap_or(0);
    let current = bis_totals(ctx, &from, &to).await?;
    let span = to - from;
    let previous = bis_totals(ctx, &(from - span), &from).await?;
    let summary = V::obj().set("waiting", waiting).set("current", current).set("previous", previous).build();
    // rust-api-ok: capped at 200 like demandByVariant (one more to see a tie at the cut)
    let rows = query_c(
        ctx,
        r#"select "back_in_stock_signup"."variant_id", "variant"."product_id", count(*) filter (where "back_in_stock_signup"."status" in ('confirmed', 'pending_confirmation'))::int8, count(*) filter (where "back_in_stock_signup"."created_at" >= $2 and "back_in_stock_signup"."created_at" < $3)::int8, count(*) filter (where "back_in_stock_signup"."status" = 'notified')::int8, min("back_in_stock_signup"."created_at") filter (where "back_in_stock_signup"."status" in ('confirmed', 'pending_confirmation')) from "back_in_stock_signup" inner join "variant" on "variant"."id" = "back_in_stock_signup"."variant_id" where "back_in_stock_signup"."store_id" = $1 group by "back_in_stock_signup"."variant_id", "variant"."product_id" order by 3 desc, 4 desc limit 201"#,
        &[&sid, &from, &to],
    )
    .await?;
    ties(&rows.iter().map(|r| (r.get::<_, i64>(2), r.get::<_, i64>(3))).collect::<Vec<_>>(), "variants")?;
    let rows: Vec<_> = rows.into_iter().take(200).collect();
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let mut labels: HashMap<uuid::Uuid, String> = HashMap::new();
    if !ids.is_empty() {
        for r in query_c(ctx, r#"select "variant"."id", "product"."title", "variant"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = any($1)"#, &[&ids]).await? {
            let p: String = r.get(1);
            let own: Option<String> = r.get::<_, Option<String>>(2).filter(|t| !t.is_empty() && t != "Default");
            labels.insert(r.get(0), match own {
                Some(o) => format!("{p} / {o}"),
                None => p,
            });
        }
    }
    let variants: Vec<V> = rows
        .iter()
        .map(|r| {
            let vid: uuid::Uuid = r.get(0);
            let pid: uuid::Uuid = r.get(1);
            V::obj()
                .set("variantId", vid.to_string())
                .set("productId", pid.to_string())
                .set("waiting", r.get::<_, i64>(2))
                .set("newSignups", r.get::<_, i64>(3))
                .set("notified", r.get::<_, i64>(4))
                .set("waitingSince", r.get::<_, Option<DateTime<Utc>>>(5).map(|d| V::Date(ms(d))).unwrap_or(V::Null))
                .set("label", labels.get(&vid).cloned().unwrap_or_else(|| vid.to_string()))
                .build()
        })
        .collect();
    Ok(V::obj()
        .set("usage", usage)
        .set("summary", summary)
        .set("campaign", V::obj().set("enabled", V::J(settings.get("enabled").cloned().unwrap_or(Value::Null))).set("title", V::J(settings.get("title").cloned().unwrap_or(Value::Null))).build())
        .set("variants", V::A(variants))
        .build())
}
