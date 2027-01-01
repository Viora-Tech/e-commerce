//! Kit batch 7 (bulk round, 26 Dec): the rest of the shared-service and simple reads. Reads
//! whose TS code writes only on first use (`ensure…`) run here once that write has already
//! happened and hand back before it, so a Rust answer never skips a TS write.
use super::kit::{self, id};
use super::tables::{AI_ACTION, LOYALTY_EARN_RULE, SHIPPING_PROFILE};
use super::zparse::{parse_or, safe_parse};
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn forbidden(msg: &'static str) -> Out {
    Out::Err(RpcError::new("FORBIDDEN", 403, msg))
}

const DAY_MS: i64 = 86_400_000;
const PAGE_SIZE_MAX: i64 = 100;

/// `new Date(Date.now() - ms)`.
fn ago(ms: i64) -> chrono::DateTime<chrono::Utc> {
    chrono::Utc::now() - chrono::Duration::milliseconds(ms)
}

/// `d.toISOString()`.
fn iso(d: chrono::DateTime<chrono::Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// `dayKey(d)` in Asia/Kolkata (UTC+5:30, no daylight saving).
fn day_key_ist(d: chrono::DateTime<chrono::Utc>) -> String {
    (d + chrono::Duration::minutes(330)).format("%Y-%m-%d").to_string()
}

/// A field of a `V::O`.
fn fv<'a>(v: &'a V, k: &str) -> &'a V {
    match v {
        V::O(f) => super::field(f, k),
        _ => &V::Null,
    }
}

fn fs(v: &V, k: &str) -> Option<String> {
    match fv(v, k) {
        V::S(s) => Some(s.clone()),
        _ => None,
    }
}

async fn store_prefs(ctx: &Ctx<'_>) -> R<Value> {
    let row = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    Ok(row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null))
}

// ---- AI activity ---------------------------------------------------------------------------

/// `ai.activity` (`listActivity`). TS first marks past-expiry proposals expired (a write): when
/// any is waiting for that, the call hands back.
pub async fn ai_activity(ctx: &Ctx<'_>, i: In) -> R<V> {
    // `z.object({...})` with defaults inside: an object is required (no input is a Zod error).
    i.object(false)?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, PAGE_SIZE_MAX)?.unwrap_or(20);
    let stale = query_opt_c(ctx, r#"select 1 from "ai_action" where ("ai_action"."status" = 'proposed' and "ai_action"."expires_at" < now()) limit 1"#, &[]).await?;
    if stale.is_some() {
        return Err(hand_back("expired proposals to mark first (TS writes)"));
    }
    let off = (page - 1).saturating_mul(per);
    // rust-api-ok: one page (perPage + 1)
    let sql = format!(r#"{}, "ai_action"."created_at"::text from "ai_action" order by "ai_action"."created_at" desc limit $1 offset $2"#, AI_ACTION.select().trim_end_matches(r#" from "ai_action""#));
    let rows = query_c(ctx, &sql, &[&(per + 1), &off]).await?;
    let keys: Vec<String> = rows.iter().map(|r| r.get::<_, String>(AI_ACTION.cols.len())).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two AI actions share a time (TS order is not fixed)"));
    }
    let mut items = Vec::new();
    for r in rows.iter().take(per as usize) {
        items.push(super::kit_batch6::action_view(ctx, r).await?);
    }
    Ok(V::obj().set("items", V::A(items)).set("hasMore", rows.len() as i64 > per).build())
}

// ---- Loyalty -------------------------------------------------------------------------------

/// `loyalty.rules.list`: TS makes the v1 rules first when the store has none (a write), so
/// that case hands back.
pub async fn loyalty_rules(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::kit_batch3::loyalty_installed(ctx).await?;
    let rows = kit::table_rows(ctx, &LOYALTY_EARN_RULE, r#"order by "loyalty_earn_rule"."position" asc, "loyalty_earn_rule"."created_at" asc, "loyalty_earn_rule"."id" asc limit 1000"#, &[]).await?;
    if rows.is_empty() {
        return Err(hand_back("no earning rules yet (TS makes the v1 ones)"));
    }
    Ok(V::A(rows))
}

// ---- Shipping profiles ---------------------------------------------------------------------

/// `listShippingProfiles` once General exists (TS makes it first, a write: hands back).
pub(super) async fn shipping_profiles(ctx: &Ctx<'_>) -> R<Vec<V>> {
    let general = query_opt_c(ctx, r#"select "id"::text from "shipping_profile" where "shipping_profile"."is_default" = true"#, &[]).await?;
    let Some(general) = general.map(|r| r.get::<_, String>(0)) else {
        return Err(hand_back("no General profile yet (TS makes it)"));
    };
    let rows = kit::table_rows(ctx, &SHIPPING_PROFILE, r#"order by "shipping_profile"."position" asc, "shipping_profile"."created_at" asc limit 1000"#, &[]).await?;
    let placed = query_c(
        ctx,
        // rust-api-ok: every placement, as profileProducts reads them
        r#"select "profile_id"::text, "product_id"::text from "shipping_profile_product" union all select spv."profile_id"::text, v."product_id"::text from "shipping_profile_variant" spv inner join "variant" v on v."id" = spv."variant_id""#,
        &[],
    )
    .await?;
    let zones = kit::table_rows(ctx, &super::tables::SHIPPING_ZONE, r#"order by "shipping_zone"."position" asc, "shipping_zone"."id" asc limit 1000"#, &[]).await?;
    let zones = super::kit_batch2::zones_with_rates(ctx, zones).await?;
    let mut out: Vec<(bool, V)> = Vec::new();
    for p in rows {
        let pid = fs(&p, "id").unwrap_or_default();
        let is_default = matches!(fv(&p, "isDefault"), V::Bool(true));
        let count = if is_default {
            V::Null
        } else {
            let mut set: Vec<String> = placed.iter().filter(|r| r.get::<_, String>(0) == pid).map(|r| r.get::<_, String>(1)).collect();
            set.sort();
            set.dedup();
            V::I(set.len() as i64)
        };
        let mine: Vec<V> = zones.iter().filter(|z| fs(z, "profileId").unwrap_or_else(|| general.clone()) == pid).cloned().collect();
        let V::O(mut f) = p else { continue };
        super::put(&mut f, "productCount", count);
        super::put(&mut f, "zones", V::A(mine));
        out.push((is_default, V::O(f)));
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(out.into_iter().map(|(_, v)| v).collect())
}

/// `shipping.profiles.list`.
pub async fn shipping_profiles_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::A(shipping_profiles(ctx).await?))
}

/// `shipping.profiles.get`: General (no products of its own) or null; a custom profile's
/// product entries hand back.
pub async fn shipping_profile_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let want = i.uuid("id")?;
    let found = shipping_profiles(ctx).await?.into_iter().find(|p| fs(p, "id").as_deref() == Some(want.as_str()));
    let Some(found) = found else { return Ok(V::Null) };
    if !matches!(fv(&found, "isDefault"), V::Bool(true)) {
        return Err(hand_back("custom profile: product entries stay in TS"));
    }
    let V::O(mut f) = found else { return Ok(V::Null) };
    super::put(&mut f, "productIds", V::A(vec![]));
    super::put(&mut f, "variantIds", V::A(vec![]));
    super::put(&mut f, "entries", V::A(vec![]));
    Ok(V::O(f))
}

// ---- Customer privacy ----------------------------------------------------------------------

/// `parseCustomerPrivacySettings(preferences)`.
fn customer_privacy(prefs: &Value) -> R<Value> {
    let empty = json!({});
    let prefs = if prefs.is_object() || prefs.is_array() { prefs } else { &empty };
    let raw = match prefs.get("customerPrivacy") {
        None => {
            let legacy = prefs.get("privacy").and_then(|p| p.get("message")).and_then(Value::as_str).unwrap_or("");
            json!({ "bannerMessage": legacy })
        }
        Some(Value::Null) => json!({}),
        Some(v) => v.clone(),
    };
    Ok(safe_parse(zprog!("customer_privacy"), &raw).map_err(hand_back)?.unwrap_or_else(|| konst!("default_customer_privacy").clone()))
}

/// `customerPrivacy.overview`: settings, grievance officer, data requests, last 30 days of consent.
pub async fn privacy_overview(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let prefs = store_prefs(ctx).await?;
    let settings = customer_privacy(&prefs)?;
    let policies_raw = if prefs.is_object() || prefs.is_array() { prefs.get("policies").cloned().unwrap_or(Value::Null) } else { Value::Null };
    let policies_raw = if policies_raw.is_null() { json!({}) } else { policies_raw };
    let policies = parse_or(zprog!("policy_settings"), &policies_raw, &json!({})).map_err(hand_back)?;
    let now = iso(chrono::Utc::now());
    let store = &ctx.scope.member.store_id;
    let req = query_opt_c(
        ctx,
        r#"select count(*) filter (where "status" in ('open', 'in_progress'))::int, count(*) filter (where "status" in ('open', 'in_progress') and "due_at" < $2::text::timestamptz)::int from "data_request" where "data_request"."store_id" = $1"#,
        &[store, &now],
    )
    .await?;
    let (open, overdue) = req.map(|r| (r.get::<_, i32>(0), r.get::<_, i32>(1))).unwrap_or((0, 0));
    let since = ago(30 * DAY_MS);
    let c = query_opt_c(
        ctx,
        r#"select count(*)::int, count(*) filter (where "analytics")::int, count(*) filter (where "marketing")::int from "cookie_consent" where "cookie_consent"."store_id" = $1 and "cookie_consent"."created_at" >= $2::text::timestamptz"#,
        &[store, &iso(since)],
    )
    .await?;
    let (total, analytics, marketing) = c.map(|r| (r.get::<_, i32>(0), r.get::<_, i32>(1), r.get::<_, i32>(2))).unwrap_or((0, 0, 0));
    let shown = query_opt_c(ctx, r#"select coalesce(sum("shown"), 0)::int from "cookie_banner_day" where "cookie_banner_day"."store_id" = $1 and "cookie_banner_day"."day" >= $2::text::date"#, &[store, &day_key_ist(since)]).await?;
    let shown = shown.map(|r| r.get::<_, i32>(0)).unwrap_or(0);
    Ok(V::obj()
        .set("settings", V::J(settings))
        .set("grievanceOfficer", V::J(policies.get("grievanceOfficer").cloned().unwrap_or(Value::Null)))
        .set("requests", V::obj().set("open", open as i64).set("overdue", overdue as i64).build())
        .set("consent30Days", V::obj().set("total", total as i64).set("analytics", analytics as i64).set("marketing", marketing as i64).build())
        .set("bannerShown30Days", shown as i64)
        .build())
}

// ---- Inbox ---------------------------------------------------------------------------------

/// `inbox.shareableDiscounts`: active codes that can be sent now, newest first (200 read).
pub async fn inbox_shareable_discounts(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::kit_batch4::inbox_state(ctx).await?;
    if !ctx.scope.can("discounts.read") {
        return Err(forbidden("You need access to discounts"));
    }
    let rows = query_c(
        ctx,
        r#"select "id"::text, "code", "title", ("starts_at" is null or "starts_at" <= now()) and ("ends_at" is null or "ends_at" > now()), "created_at"::text from "discount" where ("discount"."kind" = 'code' and "discount"."status" = 'active') order by "discount"."created_at" desc limit 200"#,
        &[],
    )
    .await?;
    let keys: Vec<String> = rows.iter().map(|r| r.get::<_, String>(4)).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two discounts share a time (TS order is not fixed)"));
    }
    Ok(V::A(
        rows.iter()
            .filter(|r| r.get::<_, Option<String>>(1).is_some_and(|c| !c.is_empty()) && r.get::<_, bool>(3))
            .map(|r| V::obj().set("id", super::cell(r, 0)).set("code", super::cell(r, 1)).set("title", super::cell(r, 2)).set("active", true).build())
            .collect(),
    ))
}

// ---- Taxes ---------------------------------------------------------------------------------

/// `store.apps` through `parseAppsSettings`.
async fn apps_settings(ctx: &Ctx<'_>, raw: &Value) -> R<Value> {
    let _ = ctx;
    parse_or(zprog!("apps_settings"), raw, &json!({})).map_err(hand_back)
}

/// `loadSettings` (invoice settings) for a store that saved them; one that never did takes its
/// defaults from the store row: hands back.
async fn invoice_settings(ctx: &Ctx<'_>) -> R<Value> {
    let Some(row) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[&ctx.scope.member.store_id]).await? else {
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

/// `financialYear(now).startYear` (India: April to March, IST).
fn fy_start_year() -> i32 {
    use chrono::Datelike;
    let ist = chrono::Utc::now() + chrono::Duration::minutes(330);
    if ist.month() >= 4 { ist.year() } else { ist.year() - 1 }
}

/// `taxes.get` (`getTaxes`): the Taxes & GST form, numbering and switches.
pub async fn taxes_get(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let Some(s) = query_opt_c(ctx, r#"select "gstin", "gst_rate_percent", "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await? else {
        return Ok(V::Null);
    };
    let invoices = invoice_settings(ctx).await?;
    let apps = apps_settings(ctx, &s.get::<_, Option<Value>>(2).unwrap_or(Value::Null)).await?;
    let entry = apps.get("settings").and_then(|x| x.get("core"));
    let tax_raw = match entry {
        Some(Value::Object(o)) => o.get("tax").filter(|t| !t.is_null()).cloned().unwrap_or(json!({})),
        _ => json!({}),
    };
    let tax = match safe_parse(zprog!("store_tax"), &tax_raw).map_err(hand_back)? {
        Some(t) => t,
        None => json!({ "pricesIncludeGst": true, "composition": false }),
    };
    let series = invoices["series"].as_array().and_then(|xs| {
        xs.iter().find(|x| x["kind"] == "tax_invoice" && x["rule"] != "export" && x["rule"] != "b2b").cloned()
    });
    let reg = query_opt_c(ctx, r#"select gr."id"::text from "gst_registration" gr inner join "business" b on b."id" = gr."business_id" where gr."is_default" = true"#, &[]).await?;
    let reg: Option<String> = reg.map(|r| r.get(0));
    let lowest: i64 = match &series {
        None => 1,
        Some(se) => {
            let sid = se["id"].as_str().unwrap_or("").to_string();
            let mut best = 1i64;
            for fy in [fy_start_year(), 0] {
                let row = query_opt_c(
                    ctx,
                    r#"select "next"::int8 from "invoice_sequence" where ("gst_registration_id"::text = $1::text or ($1::text is null and "gst_registration_id" is null)) and "series_id" = $2 and "fy_start_year" = $3"#,
                    &[&reg, &sid, &fy],
                )
                .await?;
                best = best.max(row.map(|r| r.get::<_, i64>(0)).unwrap_or(1));
            }
            best
        }
    };
    let installed = apps["installed"].as_array().is_some_and(|xs| xs.iter().any(|x| x == "gst-invoices"));
    let managed = query_opt_c(ctx, r#"select "gstin" from "gst_registration" where "gst_registration"."is_default" = true"#, &[]).await?.and_then(|r| r.get::<_, Option<String>>(0)).is_some();
    let seller = &invoices["seller"];
    let sv = |k: &str| V::J(seller.get(k).cloned().unwrap_or(Value::Null));
    let gstin: Option<String> = s.get(0);
    let form = V::obj()
        .set("gstin", gstin.unwrap_or_default())
        .set("legalName", sv("legalName"))
        .set("address", V::obj().set("line1", sv("line1")).set("line2", sv("line2")).set("city", sv("city")).set("pincode", sv("pincode")).build())
        .set("gstRatePercent", super::cell(&s, 1))
        .set("defaultHsn", V::J(invoices.get("defaultHsn").cloned().unwrap_or(Value::Null)))
        .set("pricesIncludeGst", V::J(tax["pricesIncludeGst"].clone()))
        .set("composition", V::J(tax["composition"].clone()))
        .build();
    let numbering = V::obj()
        .set("prefix", series.as_ref().and_then(|x| x.get("pattern")).filter(|p| !p.is_null()).cloned().map(V::J).unwrap_or(V::S(String::new())))
        .set("resetEachYear", series.as_ref().map(|x| x.get("resetEachYear") != Some(&Value::Bool(false))).unwrap_or(true))
        .set("nextNumber", lowest)
        .set("lowest", lowest)
        .set("pad", series.as_ref().and_then(|x| x.get("pad")).filter(|p| !p.is_null()).cloned().map(V::J).unwrap_or(V::I(4)))
        .build();
    Ok(V::obj().set("form", form).set("numbering", numbering).set("invoicesAppInstalled", installed).set("gstinManaged", managed).build())
}

/// `customerPrivacy.consent`: a customer's marketing channels, their last 100 changes and the
/// channels the store can send on.
pub async fn privacy_consent(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let cid = id(&i.uuid("customerId")?)?;
    let Some(c) = query_opt_c(ctx, r#"select "accepts_marketing", "accepts_whatsapp", "accepts_sms", "unsubscribed_at" from "customer" where "customer"."id" = $1"#, &[&cid]).await? else {
        return Err(kit::not_found("Customer not found"));
    };
    let history = kit::rows(
        ctx,
        r#"select "id", "channel", "granted", "source", "actor_type" as "actorType", "created_at" as "createdAt" from "marketing_consent_event" where "marketing_consent_event"."customer_id" = $1 order by "marketing_consent_event"."created_at" desc, "marketing_consent_event"."id" desc limit 100"#,
        &[&cid],
    )
    .await?;
    let sendable = super::kit_batch3::sendable_channels(ctx, In::new(Value::Null)).await?;
    Ok(V::obj()
        .set("channels", V::obj().set("email", super::cell(&c, 0)).set("whatsapp", super::cell(&c, 1)).set("sms", super::cell(&c, 2)).build())
        .set("unsubscribedAt", super::cell(&c, 3))
        .set("history", V::A(history))
        .set("sendable", sendable)
        .build())
}

// ---- Company contracts ---------------------------------------------------------------------

async fn contracts_on(ctx: &Ctx<'_>) -> R<bool> {
    let s = super::kit_batch2::contracts_settings(ctx, In::new(Value::Null)).await?;
    Ok(matches!(fv(&s, "enabled"), V::Bool(true)))
}

/// `orderRef`: a draft's D-number, else the order number.
fn order_ref(number: i32, draft: Option<i32>, status: &str) -> String {
    let as_draft = status == "draft" || number <= 0;
    match draft {
        Some(d) if as_draft && d != 0 => format!("D{d}"),
        _ => number.to_string(),
    }
}

/// `companyContracts.overview` (`contractOverview`): null while contracts are off.
pub async fn contracts_overview(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let company = id(&i.uuid("companyId")?)?;
    if !contracts_on(ctx).await? {
        return Ok(V::Null);
    }
    let rows = query_c(
        ctx,
        r#"select cc."id", cc."name", cc."payment_terms", cc."status", cc."updated_at", cc."sent_at", cc."viewed_at", cc."signed_at", cc."signed_name", cc."token_expires_at",
                  exists (select 1 from company_contract_event e where e.contract_id = cc."id" and e.kind = 'change_asked' and e.created_at >= cc."sent_at"),
                  o."number", o."draft_number", o."status"
           from "company_contract" cc left join "order" o on o."id" = cc."draft_order_id"
           where cc."company_id" = $1 order by cc."updated_at" desc, cc."id" desc limit 200"#,
        &[&company],
    )
    .await?;
    let keys = ["id", "name", "paymentTerms", "status", "updatedAt", "sentAt", "viewedAt", "signedAt", "signedName", "linkExpiresAt", "changeAsked"];
    let contracts: Vec<V> = rows
        .iter()
        .map(|r| {
            let mut f: Vec<(String, V)> = keys.iter().enumerate().map(|(n, k)| (k.to_string(), super::cell(r, n))).collect();
            let number: Option<i32> = r.get(11);
            let draft_ref = match number {
                None => V::Null,
                Some(n) => V::S(order_ref(n, r.get(12), &r.get::<_, String>(13))),
            };
            f.push(("draftOrderRef".into(), draft_ref));
            V::O(f)
        })
        .collect();
    let signers = query_c(
        ctx,
        r#"select s."customer_id"::text from "company_contract_signer" s inner join "customer" c on c."id" = s."customer_id" where s."company_id" = $1 and c."company_id" = $1 order by s."created_at" asc limit 1000"#,
        &[&company],
    )
    .await?;
    let in_force = query_opt_c(
        ctx,
        r#"select cc."id", cc."name", cc."payment_terms", cc."signed_at" from "company_contract" cc,
             (select to_char(now() at time zone coalesce((select "timezone" from "store" where "id" = $2), 'Asia/Kolkata'), 'YYYY-MM-DD')::date as today) t
           where cc."company_id" = $1 and cc."status" = 'signed' and cc."starts_on" <= t.today and (cc."ends_on" is null or cc."ends_on" >= t.today)
           order by cc."signed_at" desc, cc."id" desc limit 1"#,
        &[&company, &ctx.scope.member.store_id],
    )
    .await?;
    let terms = in_force
        .map(|r| V::obj().set("contractId", super::cell(&r, 0)).set("name", super::cell(&r, 1)).set("paymentTerms", super::cell(&r, 2)).set("signedAt", super::cell(&r, 3)).build())
        .unwrap_or(V::Null);
    let dues = query_c(
        ctx,
        r#"select o."id", o."payment_terms", o."payment_due_at", o."placed_at"::text from "order" o inner join "customer" c on c."id" = o."customer_id"
           where c."company_id" = $1 and o."is_test" = false and o."status" <> 'draft' and o."status" <> 'cancelled' and o."payment_status" = 'unpaid'
           order by o."placed_at" desc limit 500"#,
        &[&company],
    )
    .await?;
    let tk: Vec<Option<String>> = dues.iter().map(|r| r.get(3)).collect();
    if tk.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two unpaid orders share a time"));
    }
    Ok(V::obj()
        .set("contracts", V::A(contracts))
        .set("signerIds", V::A(signers.iter().map(|r| V::S(r.get(0))).collect()))
        .set("terms", terms)
        .set("dues", V::A(dues.iter().map(|r| V::obj().set("orderId", super::cell(r, 0)).set("paymentTerms", super::cell(r, 1)).set("dueAt", super::cell(r, 2)).build()).collect()))
        .build())
}

// ---- Theme versions ------------------------------------------------------------------------

/// `parseTemplateData`: `{ root, content }` with only well-formed sections (zones are dropped).
fn template_data(v: &Value) -> Option<(Value, Vec<Value>)> {
    let o = v.as_object()?;
    let content = o.get("content")?.as_array()?;
    let sections: Vec<Value> = content
        .iter()
        .filter(|s| s.get("type").is_some_and(Value::is_string) && s.get("props").and_then(|p| p.get("id")).is_some_and(Value::is_string))
        .cloned()
        .collect();
    let root = match o.get("root") {
        Some(r) if r.is_object() || r.is_array() => r.clone(),
        _ => json!({ "props": {} }),
    };
    Some((root, sections))
}

fn push_once(list: &mut Vec<String>, t: &str) {
    if !list.iter().any(|x| x == t) {
        list.push(t.to_string());
    }
}

type Changes = (Vec<String>, Vec<String>, Vec<String>);

/// `versionChanges(older, newer)`: section types added, removed and edited (`stable` JSON is
/// key-order free, which `Value` equality already is).
fn version_changes(older: Option<&(Value, Vec<Value>)>, newer: &(Value, Vec<Value>)) -> Changes {
    let pid = |s: &Value| s["props"]["id"].as_str().unwrap_or("").to_string();
    let ty = |s: &Value| s["type"].as_str().unwrap_or("").to_string();
    // `new Map(...)`: a repeated id keeps its first place with the last section.
    let mut before: Vec<(String, Value)> = Vec::new();
    for s in older.map(|o| o.1.as_slice()).unwrap_or(&[]) {
        match before.iter_mut().find(|(k, _)| *k == pid(s)) {
            Some(e) => e.1 = s.clone(),
            None => before.push((pid(s), s.clone())),
        }
    }
    let (mut added, mut removed, mut edited) = (vec![], vec![], vec![]);
    for s in &newer.1 {
        match before.iter().find(|(k, _)| *k == pid(s)) {
            None => push_once(&mut added, &ty(s)),
            Some((_, was)) if was.get("props") != s.get("props") => push_once(&mut edited, &ty(s)),
            _ => {}
        }
    }
    for (k, s) in &before {
        if !newer.1.iter().any(|x| pid(x) == *k) {
            push_once(&mut removed, &ty(s));
        }
    }
    if let Some(o) = older {
        let props = |r: &Value| r.get("props").filter(|p| !p.is_null()).cloned().unwrap_or(json!({}));
        if props(&o.0) != props(&newer.0) {
            push_once(&mut edited, "Page");
        }
    }
    (added, removed, edited)
}

/// `themes.versions.list` (`listThemeVersions`): saves and publishes, newest first, each with
/// what it changed.
pub async fn theme_versions(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let tid = id(&i.uuid("themeId")?)?;
    let rows = query_c(
        ctx,
        r#"select "batch_id"::text, "reason", "created_at", "created_by", "template", "suffix", "sections", "created_at"::text from "theme_version" where "theme_version"."theme_id" = $1 order by "theme_version"."created_at" desc, "theme_version"."template", "theme_version"."suffix" limit 5000"#,
        &[&tid],
    )
    .await?;
    let tk: Vec<String> = rows.iter().map(|r| format!("{}|{}|{}", r.get::<_, String>(7), r.get::<_, String>(4), r.get::<_, String>(5))).collect();
    if tk.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two versions share time and template"));
    }
    let data: Vec<Option<(Value, Vec<Value>)>> = rows.iter().map(|r| template_data(&r.get::<_, Option<Value>>(6).unwrap_or(Value::Null))).collect();
    // older[n]: Some(parse of the next older row of the same template), when there is one.
    let key = |n: usize| format!("{}.{}", rows[n].get::<_, String>(4), rows[n].get::<_, String>(5));
    let mut older: Vec<Option<Option<(Value, Vec<Value>)>>> = vec![None; rows.len()];
    for n in 0..rows.len() {
        if let Some(m) = (n + 1..rows.len()).find(|&m| key(m) == key(n)) {
            older[n] = Some(data[m].clone());
        }
    }
    struct Batch {
        id: String,
        reason: &'static str,
        created_at: V,
        created_by: V,
        templates: Vec<V>,
        parts: Vec<Changes>,
    }
    let mut batches: Vec<Batch> = Vec::new();
    for (n, r) in rows.iter().enumerate() {
        let bid: String = r.get(0);
        let at = match batches.iter().position(|b| b.id == bid) {
            Some(p) => p,
            None => {
                let reason = if r.get::<_, String>(1) == "publish" { "publish" } else { "save" };
                batches.push(Batch { id: bid, reason, created_at: super::cell(r, 2), created_by: super::cell(r, 3), templates: vec![], parts: vec![] });
                batches.len() - 1
            }
        };
        let b = &mut batches[at];
        b.templates.push(V::obj().set("template", super::cell(r, 4)).set("suffix", super::cell(r, 5)).build());
        if let (Some(d), Some(o)) = (&data[n], &older[n]) {
            b.parts.push(version_changes(o.as_ref(), d));
        }
    }
    let strs = |xs: Vec<String>| V::A(xs.into_iter().map(V::S).collect());
    Ok(V::A(
        batches
            .into_iter()
            .map(|b| {
                let (mut a, mut rm, mut ed) = (vec![], vec![], vec![]);
                for (x, y, z) in &b.parts {
                    x.iter().for_each(|t| push_once(&mut a, t));
                    y.iter().for_each(|t| push_once(&mut rm, t));
                    z.iter().for_each(|t| push_once(&mut ed, t));
                }
                V::obj()
                    .set("batchId", b.id)
                    .set("reason", b.reason)
                    .set("createdAt", b.created_at)
                    .set("createdBy", b.created_by)
                    .set("templates", V::A(b.templates))
                    .set("changes", V::obj().set("added", strs(a)).set("removed", strs(rm)).set("edited", strs(ed)).build())
                    .build()
            })
            .collect(),
    ))
}

// ---- Business and GST ----------------------------------------------------------------------

fn vj(v: &V) -> Value {
    match v {
        V::J(j) => j.clone(),
        V::S(s) => Value::String(s.clone()),
        V::Null => Value::Null,
        V::Bool(b) => Value::Bool(*b),
        V::I(n) => json!(n),
        _ => Value::Null,
    }
}

fn state_name(code: &str) -> Option<String> {
    konst!("indian_state_names").get(code).and_then(Value::as_str).map(str::to_string)
}

/// `parseLocalDelivery` / `parseStorePickup`: a truthy value that parses, else null.
fn local_option(prog: &Value, raw: &Value) -> R<V> {
    let truthy = match raw {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    };
    if !truthy {
        return Ok(V::Null);
    }
    Ok(safe_parse(prog, raw).map_err(hand_back)?.map(V::J).unwrap_or(V::Null))
}

/// `businessGst.get` (`listBusinessGst`): businesses, GST numbers and each location's state.
pub async fn business_gst(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let businesses = kit::table_rows(ctx, &super::tables::BUSINESS, r#"order by "business"."is_primary" desc, "business"."created_at" asc limit 1000"#, &[]).await?;
    let regs = query_c(
        ctx,
        &format!(r#"{} order by "gst_registration"."is_default" desc, "gst_registration"."cancelled_at" is not null, "gst_registration"."created_at" asc limit 1000"#, super::tables::GST_REGISTRATION.select()),
        &[],
    )
    .await?;
    let mut registrations = Vec::new();
    let mut registered: Vec<String> = Vec::new();
    for r in &regs {
        let mut f = super::tables::GST_REGISTRATION.fields(r);
        let gstin = fs(&V::O(f.clone()), "gstin").unwrap_or_default();
        let code: String = gstin.encode_utf16().take(2).collect::<Vec<u16>>().iter().map(|&u| char::from_u32(u as u32).unwrap_or('\u{fffd}')).collect();
        let state = konst!("gst_state_by_code").get(&code).and_then(Value::as_str).unwrap_or("").to_string();
        let raw = r.get::<_, Option<Value>>("legal_address").filter(|v| !v.is_null()).unwrap_or(json!({}));
        let addr = parse_or(zprog!("legal_address"), &raw, &json!({})).map_err(hand_back)?;
        let active = r.get::<_, Option<chrono::DateTime<chrono::Utc>>>("cancelled_at").is_none();
        if active {
            registered.push(state.clone());
        }
        super::put(&mut f, "legalAddress", V::J(addr));
        super::put(&mut f, "state", V::S(state.clone()));
        super::put(&mut f, "stateName", V::S(state_name(&state).unwrap_or_else(|| state.clone())));
        super::put(&mut f, "active", active);
        registrations.push(V::O(f));
    }
    let V::A(mut locs) = super::inventory::locations(ctx).await? else { return Err(hand_back("locations")) };
    let prio = |l: &V| match fv(l, "priority") {
        V::I(n) => *n,
        _ => 0,
    };
    let dflt = |l: &V| matches!(fv(l, "isDefault"), V::Bool(true));
    locs.sort_by(|a, b| prio(a).cmp(&prio(b)).then(dflt(b).cmp(&dflt(a))));
    let mut locations = Vec::new();
    for l in &locs {
        let code = fs(l, "stateCode").map(|s| super::input::js_trim(&s).to_uppercase()).filter(|s| !s.is_empty());
        let unregistered = code.as_ref().is_some_and(|c| !registered.contains(c));
        let courier = match fv(l, "courierPickup") {
            V::Null => V::Null,
            v => v.clone(),
        };
        locations.push(
            V::obj()
                .set("id", fv(l, "id").clone())
                .set("name", fv(l, "name").clone())
                .set("line1", fv(l, "line1").clone())
                .set("line2", fv(l, "line2").clone())
                .set("city", fv(l, "city").clone())
                .set("pincode", fv(l, "pincode").clone())
                .set("stateCode", code.clone().map(V::S).unwrap_or(V::Null))
                .set("stateName", code.as_deref().and_then(state_name).map(V::S).unwrap_or(V::Null))
                .set("isDefault", fv(l, "isDefault").clone())
                .set("gstRegistrationId", fv(l, "gstRegistrationId").clone())
                .set("stateUnregistered", unregistered)
                .set("phone", fv(l, "phone").clone())
                .set("courierPickup", courier)
                .set("localDelivery", local_option(zprog!("local_delivery"), &vj(fv(l, "localDelivery")))?)
                .set("storePickup", local_option(zprog!("store_pickup"), &vj(fv(l, "storePickup")))?)
                .set("fulfilsOnlineOrders", fv(l, "fulfilsOnlineOrders").clone())
                .set("priority", fv(l, "priority").clone())
                .build(),
        );
    }
    let ship = query_opt_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let ship: Value = ship.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let settings = parse_or(zprog!("shipping_settings"), &ship, &json!({})).map_err(hand_back)?;
    Ok(V::obj()
        .set("businesses", V::A(businesses))
        .set("registrations", V::A(registrations))
        .set("locations", V::A(locations))
        .set("maxParcels", V::J(settings["routing"]["maxParcels"].clone()))
        .build())
}

// ---- Aftercare -----------------------------------------------------------------------------

/// `aftercare.listWarrantyRules`: brand, then collection, then product rules, each with how
/// many live products it covers, and the store's brands.
pub async fn warranty_rules(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let store = &ctx.scope.member.store_id;
    let rows = query_c(
        ctx,
        r#"select w."id", w."kind", w."brand", w."product_id", w."collection_id", w."length", w."unit", w."ask_serial", w."refund_allowed", w."exchange_allowed", p."title", c."title",
                  (select m.url from product_media pm join media m on m.id = pm.media_id where pm.product_id = p."id" order by pm.position limit 1),
                  (case w."kind" when 'brand' then 0 when 'collection' then 1 else 2 end)::text || '|' || coalesce(lower(coalesce(w."brand", c."title", p."title")), '')
           from "warranty_rule" w left join "product" p on p."id" = w."product_id" left join "collection" c on c."id" = w."collection_id"
           where w."store_id" = $1
           order by case w."kind" when 'brand' then 0 when 'collection' then 1 else 2 end, lower(coalesce(w."brand", c."title", p."title")) asc limit 2000"#,
        &[store],
    )
    .await?;
    let tk: Vec<String> = rows.iter().map(|r| r.get::<_, String>(13)).collect();
    if tk.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two warranty rules sort the same"));
    }
    let key = |b: &str| super::input::js_trim(b).to_lowercase();
    let brands: Vec<String> = rows.iter().filter(|r| r.get::<_, String>(1) == "brand").filter_map(|r| r.get::<_, Option<String>>(2)).filter(|b| !b.is_empty()).map(|b| key(&b)).collect();
    let cols: Vec<uuid::Uuid> = rows.iter().filter(|r| r.get::<_, String>(1) == "collection").filter_map(|r| r.get::<_, Option<uuid::Uuid>>(4)).collect();
    let mut brand_counts: Vec<(String, i64)> = vec![];
    if !brands.is_empty() {
        for r in query_c(
            ctx,
            r#"select lower(trim("vendor")), count(*)::int from "product" where "store_id" = $1 and "status" <> 'archived' and "is_system_test" = false and lower(trim("vendor")) = any($2) group by lower(trim("vendor"))"#,
            &[store, &brands],
        )
        .await?
        {
            brand_counts.push((r.get(0), r.get::<_, i32>(1) as i64));
        }
    }
    let mut col_counts: Vec<(uuid::Uuid, i64)> = vec![];
    if !cols.is_empty() {
        for r in query_c(
            ctx,
            r#"select cp."collection_id", count(*)::int from "collection_product" cp inner join "product" p on p."id" = cp."product_id" where p."store_id" = $1 and p."status" <> 'archived' and p."is_system_test" = false and cp."store_id" = $1 and cp."collection_id" = any($2) group by cp."collection_id""#,
            &[store, &cols],
        )
        .await?
        {
            col_counts.push((r.get(0), r.get::<_, i32>(1) as i64));
        }
    }
    let names = ["id", "kind", "brand", "productId", "collectionId", "length", "unit", "askSerial", "refundAllowed", "exchangeAllowed", "productTitle", "collectionTitle", "imageUrl"];
    let rules: Vec<V> = rows
        .iter()
        .map(|r| {
            let mut f: Vec<(String, V)> = names.iter().enumerate().map(|(n, k)| (k.to_string(), super::cell(r, n))).collect();
            let kind: String = r.get(1);
            let count = match kind.as_str() {
                "brand" => {
                    let k = r.get::<_, Option<String>>(2).map(|b| key(&b)).unwrap_or_default();
                    V::I(brand_counts.iter().find(|(b, _)| *b == k).map(|x| x.1).unwrap_or(0))
                }
                "collection" => {
                    let c: Option<uuid::Uuid> = r.get(4);
                    V::I(col_counts.iter().find(|(x, _)| Some(*x) == c).map(|x| x.1).unwrap_or(0))
                }
                _ => V::Null,
            };
            f.push(("productCount".into(), count));
            V::O(f)
        })
        .collect();
    let brands = query_c(ctx, r#"select distinct "vendor" from "product" where "store_id" = $1 and "vendor" is not null and "vendor" <> '' order by "vendor" asc limit 5000"#, &[store]).await?;
    Ok(V::obj().set("rules", V::A(rules)).set("brands", V::A(brands.iter().map(|r| V::S(r.get(0))).collect())).build())
}
