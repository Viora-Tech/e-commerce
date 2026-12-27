//! Small store calls left on TS (leftovers round 2, unswept):
//! - `ai.status`, `ai.settings`, `ai.saveSettings` (services/ai/settings.service.ts with core's
//!   `loadAiSettings`, `aiUsageForMonth`, `saveAiFeatures`; the plan and quota rules are
//!   `ai_client.rs`'s, already used by the AI gate).
//! - `apps.orderStates` (`storeOrderStates`): the GST invoices app is the only app with
//!   `orderStates`; its `gstOrderStates` (order-states.ts + challan-rules.ts) is copied here.
//!
//! Hands back: input Zod would refuse, a malformed AI env or the offline mock model
//! (`ai_client::provider`), and any app with order states other than GST invoices.
use super::ai_client::{self, ai_month, provider, Provider};
use super::writes::{record_change, NEW_ID_SQL};
use super::{bad_input, exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use serde_json::{Map, Value};

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}

pub const ROUTES: &[(&str, Spec)] = &[
    // storeProcedure: any member.
    ("ai.status", Spec { required: None, any: &[], write: false }),
    ("ai.settings", read("settings.read")),
    ("ai.saveSettings", Spec { required: Some("settings.manage"), any: &[], write: true }),
    ("apps.orderStates", read("orders.read")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "ai.status" => ai_status(ctx).await,
        "ai.settings" => ai_settings_view(ctx).await,
        "ai.saveSettings" => ai_save_settings(ctx, i).await,
        "apps.orderStates" => order_states(ctx, i).await,
        _ => return None,
    })
}

// ---- AI ---------------------------------------------------------------------------------------

/// `AI_FEATURES`, in order.
const AI_FEATURES: [&str; 4] = ["productWriter", "assistant", "bulkWriter", "documentReader"];

/// `parseFeatureToggles`: missing ones on; `askStore: false` (the old name) keeps the assistant off.
fn feature_toggles(raw: &Value) -> Vec<(&'static str, bool)> {
    let empty = Map::new();
    let src = raw.as_object().unwrap_or(&empty);
    let legacy_off = src.get("assistant").is_none() && src.get("askStore") == Some(&Value::Bool(false));
    AI_FEATURES
        .iter()
        .map(|f| {
            let v = if *f == "assistant" && legacy_off { Some(&Value::Bool(false)) } else { src.get(*f) };
            (*f, v != Some(&Value::Bool(false)))
        })
        .collect()
}

fn toggles_v(t: &[(&'static str, bool)]) -> V {
    V::O(t.iter().map(|(k, v)| (k.to_string(), V::Bool(*v))).collect())
}

/// `FEATURE_PERMISSION[f]`: the permission(s) of which the member needs one.
fn feature_permissions(f: &str) -> Vec<&'static str> {
    match f {
        "productWriter" | "bulkWriter" => vec!["products.write"],
        "assistant" => super::askai::assistant_permissions(),
        _ => vec!["inventory.write"],
    }
}

/// `ai.status`: which AI buttons this member sees.
async fn ai_status(ctx: &Ctx<'_>) -> R<V> {
    let configured = provider()?.is_some();
    let mut out = V::obj().set("configured", configured);
    if !configured {
        for f in AI_FEATURES {
            out = out.set(f, false);
        }
        return Ok(out.build());
    }
    let (_, features, _, _) = ai_client::ai_settings(ctx).await?;
    for (f, on) in feature_toggles(&features) {
        out = out.set(f, on && feature_permissions(f).iter().any(|p| ctx.scope.can(p)));
    }
    Ok(out.build())
}

#[derive(Default, Clone, Copy)]
struct Totals {
    calls: f64,
    input: f64,
    output: f64,
    credits: f64,
}

fn totals_v(t: &Totals) -> V {
    V::obj().set("calls", V::F(t.calls)).set("inputTokens", V::F(t.input)).set("outputTokens", V::F(t.output)).set("credits", V::F(t.credits)).build()
}

/// `aiUsageForMonth`: per feature and in total, added up in row order like TS.
async fn usage_for_month(ctx: &Ctx<'_>, month: &str) -> R<V> {
    let rows = query_c(
        ctx,
        r#"select "feature", "calls", "input_tokens", "output_tokens", "credit_millis" from "ai_usage" where ("ai_usage"."store_id" = $1 and "ai_usage"."month" = $2)"#,
        &[&ctx.scope.member.store_id, &month],
    )
    .await?;
    let mut by: Vec<(&'static str, Totals)> = AI_FEATURES.iter().map(|f| (*f, Totals::default())).collect();
    let mut total = Totals::default();
    for r in &rows {
        let feature: String = r.get(0);
        let (calls, input, output, millis) = (r.get::<_, i32>(1) as f64, r.get::<_, i32>(2) as f64, r.get::<_, i32>(3) as f64, r.get::<_, i32>(4) as f64);
        let add = |t: &mut Totals| {
            t.calls += calls;
            t.input += input;
            t.output += output;
            t.credits += millis / 1000.0;
        };
        if let Some((_, t)) = by.iter_mut().find(|(f, _)| *f == feature) {
            add(t);
        }
        add(&mut total);
    }
    Ok(V::obj()
        .set("month", month.to_string())
        .set("total", totals_v(&total))
        .set("byFeature", V::O(by.iter().map(|(f, t)| (f.to_string(), totals_v(t))).collect()))
        .build())
}

fn opt_num(n: Option<f64>) -> V {
    n.map(V::F).unwrap_or(V::Null)
}

/// `aiSettingsView`: plan, usage this month against the quota, the switches and writing quality.
async fn ai_settings_view(ctx: &Ctx<'_>) -> R<V> {
    let (stored_plan, features, quality, extra) = ai_client::ai_settings(ctx).await?;
    // aiStoreFacts: the store's slug ('' when the row is missing).
    let slug: String = query_opt_c(ctx, r#"select "slug" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.map(|r| r.get(0)).unwrap_or_default();
    let usage = usage_for_month(ctx, &ai_month(chrono::Utc::now())).await?;
    // effectiveAiPlan
    let plan = if !slug.is_empty() && ai_client::unlimited(&slug) { "pro".to_string() } else { stored_plan };
    let p = provider()?;
    let (credits, calls, tokens) = ai_client::plan_quota(&plan);
    let provider_v = match &p {
        None => V::Null,
        Some(Provider::Gateway { .. }) => V::from("gateway"),
        Some(Provider::OpenRouter { .. }) => V::from("openrouter"),
    };
    Ok(V::obj()
        .set("configured", p.is_some())
        .set("provider", provider_v)
        .set("plan", plan)
        .set("quota", V::obj().set("credits", V::F(credits)).set("calls", opt_num(calls)).set("tokens", opt_num(tokens)).build())
        .set("usage", usage)
        .set("features", toggles_v(&feature_toggles(&features)))
        .set("writingQuality", quality)
        .set("extraCredits", V::F(extra))
        .set("models", V::obj().set("fast", ai_client::model_id("fast")).set("strong", ai_client::model_id("strong")).build())
        .build())
}

/// `ai.saveSettings` input: `features` a partial record of the four features (booleans), and an
/// optional `writingQuality`.
fn save_input(i: &In) -> R<(Vec<(String, bool)>, Option<String>)> {
    i.object(false)?;
    let raw = i.raw();
    let Some(Value::Object(f)) = raw.get("features") else { return Err(bad_input("features")) };
    let mut changes = Vec::new();
    for (k, v) in f {
        if !AI_FEATURES.contains(&k.as_str()) {
            return Err(bad_input("features key"));
        }
        let Value::Bool(b) = v else { return Err(bad_input("features value")) };
        changes.push((k.clone(), *b));
    }
    let quality = match raw.get("writingQuality") {
        None => None,
        Some(Value::String(q)) if q == "standard" || q == "best" => Some(q.clone()),
        Some(_) => return Err(bad_input("writingQuality")),
    };
    Ok((changes, quality))
}

/// `saveAiFeatures` then `aiSettingsView`.
async fn ai_save_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (changes, quality) = save_input(&i)?;
    let (_, features, current_quality, _) = ai_client::ai_settings(ctx).await?;
    let mut merged = Map::new();
    for (f, on) in feature_toggles(&features) {
        merged.insert(f.to_string(), Value::Bool(on));
    }
    for (k, b) in changes {
        merged.insert(k, Value::Bool(b));
    }
    let merged = Value::Object(merged);
    let quality = quality.unwrap_or(current_quality);
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL (`newId()`, the schema's $defaultFn) is a fixed fragment
            r#"insert into "ai_settings" ("id", "store_id", "plan", "features", "writing_quality", "extra_credit_millis", "updated_at") values ({}, $1, default, $2, $3, default, default) on conflict ("store_id") do update set "features" = $2, "writing_quality" = $3, "updated_at" = now()"#,
            NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &merged, &quality],
    )
    .await?;
    let out = ai_settings_view(ctx).await?;
    record_change(ctx, "ai.saveSettings", &i, &out).await;
    Ok(out)
}

// ---- Apps: order states -----------------------------------------------------------------------

/// `ORDER_STATES_MAX`.
const ORDER_STATES_MAX: usize = 100;

/// `apps.orderStates`: what installed apps say about these orders, keyed by order id then app id.
async fn order_states(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let ids = match i.raw().get("orderIds") {
        Some(Value::Array(a)) if a.len() <= ORDER_STATES_MAX => a.iter().map(super::input::uuid_item).collect::<Option<Vec<String>>>().ok_or_else(|| bad_input("orderIds"))?,
        _ => return Err(bad_input("orderIds")),
    };
    if ids.is_empty() {
        return Ok(V::obj().build());
    }
    // storeAppStates: only GST invoices has `orderStates`; it is ready when installed and set up
    // (a built-in kind app with no setupState: installed is enough) and has a `whenState` action.
    let defs: Vec<Value> = serde_json::from_str(include_str!("order_actions.json")).map_err(|e| Out::Fallback(format!("order_actions.json: {e}")))?;
    let gst = defs.iter().find(|a| a["id"] == "gst-invoices");
    let Some(gst) = gst else { return Ok(V::obj().build()) };
    if gst.get("setupState").and_then(Value::as_bool).unwrap_or(false) || gst["kind"] != "builtin" {
        return Err(Out::Fallback("gst-invoices decides set-up itself".into()));
    }
    let has_when = gst["actions"].as_array().is_some_and(|a| a.iter().any(|x| x.get("whenState").is_some_and(|w| !w.is_null())));
    let apps: Option<Value> = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let installed = gst.get("builtIn").and_then(Value::as_bool).unwrap_or(false) || super::dashboard::apps_installed(apps.as_ref()).iter().any(|a| a == "gst-invoices");
    if !installed || !has_when {
        return Ok(V::obj().build());
    }
    let states = gst_order_states(ctx, &ids).await?;
    // Only the asked ids, exactly as sent (an upper-case id never matches Postgres' lower case).
    let out: Vec<(String, V)> = states
        .into_iter()
        .filter(|(id, names)| ids.contains(id) && !names.is_empty())
        .map(|(id, names)| (id, V::obj().set("gst-invoices", V::A(names.into_iter().map(V::from).collect())).build()))
        .collect();
    Ok(V::O(out))
}

/// `invoiceStates(docs, parcels)`.
fn invoice_states(docs: &[(Option<String>, String, String)], parcels: i64) -> Vec<&'static str> {
    let issued: Vec<_> = docs.iter().filter(|d| d.1 == "issued").collect();
    if issued.is_empty() {
        return vec![];
    }
    let waiting = docs.iter().any(|d| d.1 == "draft");
    let mut covered: Vec<&str> = issued.iter().map(|d| d.0.as_deref().unwrap_or("order")).collect();
    covered.sort_unstable();
    covered.dedup();
    let mut states = Vec::new();
    if !waiting && covered.len() as i64 >= parcels.max(1) {
        states.push("invoiced");
    }
    states.push(if issued.iter().any(|d| d.2 != "external") { "invoice-pdf" } else { "invoiced-outside" });
    states
}

/// `gstOrderStates`: (order id, states) in TS's insertion order: invoiced orders first (in the
/// invoice rows' order), then challan-ok added to existing or new entries (in the order rows' order).
async fn gst_order_states(ctx: &Ctx<'_>, ids: &[String]) -> R<Vec<(String, Vec<&'static str>)>> {
    let mut out: Vec<(String, Vec<&'static str>)> = Vec::new();
    let docs = query_c(
        ctx,
        r#"select "order_id"::text, "fulfillment_order_id"::text, "status", "source" from "invoice" where ("invoice"."order_id" = any($1::text[]::uuid[]) and "invoice"."kind" = 'tax_invoice' and "invoice"."status" <> 'cancelled')"#,
        &[&ids],
    )
    .await?;
    if !docs.is_empty() {
        let parcel_rows = query_c(
            ctx,
            r#"select "order_id"::text, count(*) from "fulfillment_order" where ("fulfillment_order"."order_id" = any($1::text[]::uuid[]) and "fulfillment_order"."status" <> 'cancelled') group by "fulfillment_order"."order_id""#,
            &[&ids],
        )
        .await?;
        let parcels = |o: &str| parcel_rows.iter().find(|r| r.get::<_, String>(0) == o).map(|r| r.get::<_, i64>(1)).unwrap_or(0);
        let mut by: Vec<(String, Vec<(Option<String>, String, String)>)> = Vec::new();
        for d in &docs {
            let Some(order_id) = d.get::<_, Option<String>>(0) else { continue };
            let doc = (d.get::<_, Option<String>>(1), d.get::<_, String>(2), d.get::<_, String>(3));
            match by.iter_mut().find(|(o, _)| *o == order_id) {
                Some((_, list)) => list.push(doc),
                None => by.push((order_id, vec![doc])),
            }
        }
        for (order_id, list) in by {
            let states = invoice_states(&list, parcels(&order_id));
            if !states.is_empty() {
                out.push((order_id, states));
            }
        }
    }
    // challanBlocks for the page: a challan can be made when no rule blocks it.
    let rows = query_c(
        ctx,
        r#"select "order"."id"::text, "order"."status", "order"."is_test", "order"."total_paise", "order"."carried_over_paise", "address"."country", exists (select 1 from "invoice" where "invoice"."order_id" = "order"."id" and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued'), exists (select 1 from "delivery_challan" where "delivery_challan"."order_id" = "order"."id" and "delivery_challan"."status" = 'issued'), exists (select 1 from "order_line" where "order_line"."order_id" = "order"."id" and "order_line"."quantity" > 0 and not "order_line"."gift_card"), (select count(distinct "fulfillment_order"."gst_registration_id") from "fulfillment_order" where "fulfillment_order"."order_id" = "order"."id" and "fulfillment_order"."status" <> 'cancelled')::int from "order" left join "address" on "address"."id" = "order"."shipping_address_id" where ("order"."store_id" = $1 and "order"."id" = any($2::text[]::uuid[]))"#,
        &[&ctx.scope.member.store_id, &ids],
    )
    .await?;
    for r in &rows {
        let status: String = r.get(1);
        let carried: Option<i32> = r.get(4);
        let country: Option<String> = r.get(5);
        let blocked = status == "draft"
            || status == "cancelled"
            || r.get::<_, bool>(2)
            || r.get::<_, bool>(6)
            || r.get::<_, bool>(7)
            || r.get::<_, i32>(3) > carried.unwrap_or(0)
            || !r.get::<_, bool>(8)
            || country.map(|c| c.to_uppercase()).as_deref() != Some("IN")
            || r.get::<_, i32>(9) > 1;
        if blocked {
            continue;
        }
        let id: String = r.get(0);
        match out.iter_mut().find(|(o, _)| *o == id) {
            Some((_, s)) => s.push("challan-ok"),
            None => out.push((id, vec!["challan-ok"])),
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn toggles_like_ts() {
        let t = feature_toggles(&json!({ "askStore": false }));
        assert_eq!(t, vec![("productWriter", true), ("assistant", false), ("bulkWriter", true), ("documentReader", true)]);
        let t = feature_toggles(&json!({ "askStore": false, "assistant": true, "bulkWriter": false }));
        assert_eq!(t, vec![("productWriter", true), ("assistant", true), ("bulkWriter", false), ("documentReader", true)]);
        let t = feature_toggles(&json!("junk"));
        assert!(t.iter().all(|(_, on)| *on));
        // Only an explicit false turns a feature off.
        let t = feature_toggles(&json!({ "productWriter": 0, "assistant": null }));
        assert!(t.iter().all(|(_, on)| *on));
    }

    #[test]
    fn invoice_states_like_ts() {
        let d = |fo: Option<&str>, st: &str, src: &str| (fo.map(String::from), st.to_string(), src.to_string());
        assert!(invoice_states(&[d(None, "draft", "koomerce")], 1).is_empty());
        assert_eq!(invoice_states(&[d(None, "issued", "koomerce")], 0), vec!["invoiced", "invoice-pdf"]);
        assert_eq!(invoice_states(&[d(Some("a"), "issued", "external")], 2), vec!["invoiced-outside"]);
        assert_eq!(invoice_states(&[d(Some("a"), "issued", "external"), d(Some("b"), "issued", "koomerce")], 2), vec!["invoiced", "invoice-pdf"]);
        assert_eq!(invoice_states(&[d(Some("a"), "issued", "koomerce"), d(Some("b"), "draft", "koomerce")], 1), vec!["invoice-pdf"]);
    }

    #[test]
    fn save_input_refuses_like_zod() {
        assert!(save_input(&In::new(json!({ "features": { "assistant": false } }))).is_ok());
        assert!(save_input(&In::new(json!({ "features": {}, "writingQuality": "best" }))).is_ok());
        assert!(save_input(&In::new(json!({ "features": { "askStore": false } }))).is_err());
        assert!(save_input(&In::new(json!({ "features": { "assistant": 1 } }))).is_err());
        assert!(save_input(&In::new(json!({ "features": {}, "writingQuality": null }))).is_err());
        assert!(save_input(&In::new(json!({}))).is_err());
    }
}
