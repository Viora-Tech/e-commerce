//! Kit batch 14 (bulk round, 25 Dec): the last plain reads. Settings › MCP & API (grants and the
//! activity log, core api-access/service.ts), the sidebar's plan usage card, Settings › Domains
//! (core domains/service.ts `domainView`, with the records the server's env asks for), the GST
//! bulk bar's PDF check, the payments test-mode flag, WhatsApp Home figures and the serial
//! numbers' tracked products. Anything the copy cannot be sure of hands back to TS.
use super::kit_writes_a::parse_in;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// JS Date precision.
fn ms(d: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp_millis(d.timestamp_millis()).unwrap_or(d)
}

// ---- Settings › MCP & API ----------------------------------------------------------------------

/// `mcpClientOf`.
fn mcp_client_of(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    if n.contains("claude") {
        Some("claude")
    } else if n.contains("chatgpt") || n.contains("openai") {
        Some("chatgpt")
    } else if n.contains("cursor") {
        Some("cursor")
    } else if n.contains("visual studio") || n.contains("vs code") || n.contains("vscode") {
        Some("vscode")
    } else {
        None
    }
}

/// `apiAccess.grants` (`listApiGrants`): live clients and tokens, newest first.
pub async fn api_grants(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let t = &super::tables::API_GRANT;
    // rust-api-ok: the store's live grants (a handful; RLS scopes them like TS)
    let rows = query_c(ctx, &format!(r#"{} where "api_grant"."revoked_at" is null order by "api_grant"."created_at" desc"#, t.select()), &[]).await?;
    let created: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(16)).collect();
    if created.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two grants made at the same time (TS order is not fixed)"));
    }
    let mut users: Vec<String> = Vec::new();
    for r in &rows {
        let u: String = r.get(5);
        if !users.contains(&u) {
            users.push(u);
        }
    }
    let mut members: HashMap<String, V> = HashMap::new();
    if !users.is_empty() {
        for r in query_c(
            ctx,
            r#"select "store_member"."user_id", "user"."name", "role"."name" from "store_member" inner join "role" on "role"."id" = "store_member"."role_id" inner join "user" on "user"."id" = "store_member"."user_id" where ("store_member"."store_id" = $1 and "store_member"."user_id" = any($2))"#,
            &[&ctx.scope.member.store_id, &users],
        )
        .await?
        {
            members.insert(r.get(0), V::obj().set("name", r.get::<_, String>(1)).set("role", r.get::<_, String>(2)).build());
        }
    }
    let now = Utc::now();
    let (mut clients, mut tokens) = (Vec::new(), Vec::new());
    for r in &rows {
        let f = t.fields(r);
        let kind: String = r.get(2);
        let name: String = r.get(3);
        let expires: Option<DateTime<Utc>> = if kind == "token" { r.get(9) } else { r.get(11) };
        let expired = expires.is_some_and(|e| ms(e) <= ms(now));
        let user: String = r.get(5);
        let v = V::obj()
            .set("id", super::field(&f, "id").clone())
            .set("kind", kind.clone())
            .set("name", name.clone())
            .set("client", if kind == "oauth" { mcp_client_of(&name) } else { None })
            .set("hint", super::field(&f, "hint").clone())
            .set("scopes", super::field(&f, "scopes").clone())
            .set("member", members.get(&user).cloned().unwrap_or(V::Null))
            .set("createdAt", super::field(&f, "createdAt").clone())
            .set("lastUsedAt", super::field(&f, "lastUsedAt").clone())
            .set("lastIp", super::field(&f, "lastIp").clone())
            .set("expiresAt", expires.map(V::Date).unwrap_or(V::Null))
            .set("status", if expired { "expired" } else { "active" })
            .build();
        match kind.as_str() {
            "oauth" => clients.push(v),
            "token" => tokens.push(v),
            _ => {}
        }
    }
    Ok(V::obj().set("clients", V::A(clients)).set("tokens", V::A(tokens)).build())
}

const ACTIVITY_DAYS: i64 = 90;

/// `apiAccess.activity` (`listApiActivity`): the last 90 days, newest first, with counts.
pub async fn api_activity(ctx: &Ctx<'_>, i: In) -> R<V> {
    let q = parse_in(zprog!("in_api_activity"), &i)?;
    let filter = q["filter"].as_str().unwrap_or("all").to_string();
    let limit = q["limit"].as_i64().ok_or_else(|| hand_back("limit"))?;
    let before = match q["before"].as_str() {
        None => None,
        Some(b) => Some(ms(DateTime::parse_from_rfc3339(b).map_err(|_| hand_back("before: a date JS may read differently"))?.with_timezone(&Utc))),
    };
    let now = Utc::now();
    let since = ms(now) - Duration::days(ACTIVITY_DAYS);
    let mut s = super::order_where::Sql::default();
    let mut w = vec![format!(r#""api_activity"."created_at" >= {}"#, s.p(since))];
    if filter != "all" {
        w.push(format!(r#""api_activity"."kind" = any({})"#, s.p(vec![filter.clone()])));
    }
    if let Some(b) = before {
        w.push(format!(r#""api_activity"."created_at" < {}"#, s.p(b)));
    }
    let lim = s.p(limit + 2);
    let sql = format!( // rust-api-ok: a page of the log (limit + 2, to see equal times at the edge)
        r#"select "api_activity"."id", "api_activity"."kind", "api_activity"."summary", "api_activity"."detail", "api_activity"."ai_action_id", "ai_action"."status", "ai_action"."expires_at", "api_activity"."created_at" from "api_activity" left join "ai_action" on "ai_action"."id" = "api_activity"."ai_action_id" where {} order by "api_activity"."created_at" desc limit {lim}"#,
        w.join(" and ")
    );
    let rows = query_c(ctx, &sql, &s.refs()).await?;
    let times: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(7)).collect();
    // Equal times inside the page, or between the last shown row and the next, leave TS's order open.
    let upto = (limit as usize + 1).min(times.len());
    if times[..upto].windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two log rows at the same time (TS order is not fixed)"));
    }
    let grouped = query_c(
        ctx,
        r#"select "api_activity"."kind", count(*)::int from "api_activity" where "api_activity"."created_at" >= $1 group by "api_activity"."kind""#,
        &[&since],
    )
    .await?;
    let by: HashMap<String, i64> = grouped.iter().map(|r| (r.get(0), r.get::<_, i32>(1) as i64)).collect();
    let page: Vec<_> = rows.iter().take(limit as usize).collect();
    let items = page
        .iter()
        .map(|r| {
            let approval: Option<String> = r.get(5);
            let exp: Option<DateTime<Utc>> = r.get(6);
            let status = match (&approval, exp) {
                (Some(a), Some(e)) if a == "proposed" && ms(e) <= ms(now) => Some("expired".to_string()),
                _ => approval,
            };
            let ai: Option<uuid::Uuid> = r.get(4);
            V::obj()
                .set("id", r.get::<_, uuid::Uuid>(0).to_string())
                .set("kind", r.get::<_, String>(1))
                .set("summary", r.get::<_, String>(2))
                .set("detail", r.get::<_, Option<String>>(3))
                .set("approvalId", if status.as_deref() == Some("proposed") { ai.map(|a| a.to_string()) } else { None })
                .set("approvalStatus", status)
                .set("createdAt", V::Date(r.get(7)))
                .build()
        })
        .collect();
    let n = |k: &str| by.get(k).copied().unwrap_or(0);
    let next = if rows.len() as i64 > limit { page.last().map(|r| V::S(ms(r.get::<_, DateTime<Utc>>(7)).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())) } else { None };
    Ok(V::obj()
        .set("items", V::A(items))
        .set(
            "counts",
            V::obj().set("all", by.values().sum::<i64>()).set("read", n("read")).set("change", n("change")).set("approval", n("approval")).set("blocked", n("blocked")).build(),
        )
        .set("next", next.unwrap_or(V::Null))
        .build())
}

/// `csvCell`: a leading formula character gets an apostrophe; quotes when needed.
fn csv_cell(value: &str) -> String {
    let v = if value.starts_with(['=', '+', '-', '@', '\t', '\r']) { format!("'{value}") } else { value.to_string() };
    if v.contains(['"', ',', '\r', '\n']) {
        format!("\"{}\"", v.replace('"', "\"\""))
    } else {
        v
    }
}

/// `apiAccess.activityCsv` (`apiActivityCsv`): every row of the last 90 days.
pub async fn api_activity_csv(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let since = ms(Utc::now()) - Duration::days(ACTIVITY_DAYS);
    let rows = query_c(
        ctx,
        r#"select "created_at", "kind", "tool", "summary", "detail" from "api_activity" where "api_activity"."created_at" >= $1 order by "api_activity"."created_at" desc limit 50001"#,
        &[&since],
    )
    .await?;
    if rows.len() > 50_000 {
        return Err(hand_back("past the 50,000-row cap (TS order at the edge)"));
    }
    let times: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(0)).collect();
    if times.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two log rows at the same time (TS order is not fixed)"));
    }
    let mut lines = vec!["Time,Kind,Tool,What happened,Details".to_string()];
    for r in &rows {
        let at: DateTime<Utc> = r.get(0);
        let cells = [
            ms(at).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
            r.get::<_, String>(1),
            r.get::<_, Option<String>>(2).unwrap_or_default(),
            r.get::<_, String>(3),
            r.get::<_, Option<String>>(4).unwrap_or_default(),
        ];
        lines.push(cells.iter().map(|c| csv_cell(c)).collect::<Vec<_>>().join(","));
    }
    Ok(V::S(format!("{}\n", lines.join("\n"))))
}

// ---- Sidebar plan usage (api routers/billing.ts planUsageCard) --------------------------------

/// `billing.usage`.
pub async fn billing_usage(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::shell::usage_card(ctx, Utc::now()).await
}

// ---- Payments test mode ------------------------------------------------------------------------

/// `payments.testMode` (`checkoutTestMode(loadSettings())`): the flag only, no keys.
pub async fn payments_test_mode(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let r = query_opt_c(ctx, r#"select "payments" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<Value> = r.and_then(|r| r.get(0));
    Ok(V::obj().set("testMode", super::payment_settings::test_mode(raw.as_ref())).build())
}

// ---- Settings › Domains ------------------------------------------------------------------------

const MULTI_LABEL_SUFFIXES: [&str; 18] = [
    "co.in", "net.in", "org.in", "firm.in", "gen.in", "ind.in", "ac.in", "edu.in", "res.in", "gov.in", "co.uk", "org.uk", "com.au", "net.au", "co.nz", "com.sg", "com.my", "co.za",
];

/// `apexOf`.
pub(super) fn apex_of(host: &str) -> String {
    let labels: Vec<&str> = host.split('.').collect();
    let last_two = labels[labels.len().saturating_sub(2)..].join(".");
    let take = if MULTI_LABEL_SUFFIXES.contains(&last_two.as_str()) { 3 } else { 2 };
    labels[labels.len().saturating_sub(take)..].join(".")
}

pub(super) fn is_apex(host: &str) -> bool {
    apex_of(host) == host
}

const DOC_A_RECORD: &str = "192.0.2.10";
const DOC_CNAME_TARGET: &str = "shops.waimers.localhost";

/// `domainTargets()` and `apexRedirectOnly(env().DOMAIN_PROVIDER)`, read from the env names TS
/// reads. A value TS's env check would refuse hands back.
pub(super) fn domain_env() -> R<(String, String, bool)> {
    let var = |k: &str| std::env::var(k).ok();
    let provider = var("DOMAIN_PROVIDER").unwrap_or_else(|| "dev".into());
    if !["dev", "dns", "cloudflare"].contains(&provider.as_str()) {
        return Err(hand_back("DOMAIN_PROVIDER: a value TS's env refuses"));
    }
    let a = var("STOREFRONT_A_RECORD").unwrap_or_else(|| DOC_A_RECORD.into());
    let ipv4 = regex::Regex::new(r"^((25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)$").expect("re");
    if !ipv4.is_match(&a) {
        return Err(hand_back("STOREFRONT_A_RECORD: not what TS's env takes"));
    }
    let cname = var("STOREFRONT_CNAME_TARGET").unwrap_or_else(|| DOC_CNAME_TARGET.into());
    if cname.encode_utf16().count() < 3 {
        return Err(hand_back("STOREFRONT_CNAME_TARGET: too short for TS's env"));
    }
    // The env refines (a real address for dns and cloudflare) make TS throw: hand back.
    if provider != "dev" && (a == DOC_A_RECORD || (provider == "cloudflare" && cname == DOC_CNAME_TARGET)) {
        return Err(hand_back("DOMAIN_PROVIDER needs a real address (TS's env throws)"));
    }
    let redirect_only = provider == "cloudflare";
    Ok((a, cname, redirect_only))
}

fn record(ty: &str, name: &str, value: &str, purpose: &str) -> V {
    V::obj().set("type", ty).set("name", name.to_string()).set("value", value.to_string()).set("purpose", purpose).build()
}

/// `domainView(row, targets, { apexRedirectOnly })`.
pub(super) fn domain_view(row: &tokio_postgres::Row, env: &(String, String, bool)) -> R<V> {
    let t = &super::tables::STORE_DOMAIN;
    let mut f = t.fields(row);
    f.retain(|(k, _)| k != "storeId");
    let host: String = row.get(2);
    let primary: bool = row.get(3);
    let kind: String = row.get(4);
    let ssl: String = row.get(6);
    let token: Option<String> = row.get(8);
    let error: Option<String> = row.get(9);
    let edge: Option<Value> = row.get(16);
    super::put(&mut f, "sslReason", if ssl == "failed" { Some(if error.as_deref() == Some("DNS not pointing here yet") { "dns" } else { "certificate" }) } else { None });
    super::put(
        &mut f,
        "heldElsewhere",
        error.as_deref() == Some("This domain is still connected to another host. Remove it from your old store or website host, wait a few minutes, then press Verify connection."),
    );
    super::put(&mut f, "redirectOnly", env.2 && kind == "custom" && !primary && is_apex(&host));
    let records = if kind == "platform" {
        vec![]
    } else {
        let name = if is_apex(&host) { "@".to_string() } else { host[..host.len() - apex_of(&host).len() - 1].to_string() };
        let mut out = vec![if is_apex(&host) { record("A", "@", &env.0, "routing") } else { record("CNAME", &name, &env.1, "routing") }];
        if let Some(tok) = token.filter(|t| !t.is_empty()) {
            let label = if name == "@" { "_waimers-verify".to_string() } else { format!("_waimers-verify.{name}") };
            out.push(record("TXT", &label, &tok, "verification"));
        }
        match edge {
            None | Some(Value::Null) => {}
            Some(Value::Array(a)) => out.extend(a.into_iter().map(V::J)),
            Some(_) => return Err(hand_back("edge records: not a list")),
        }
        out
    };
    super::put(&mut f, "records", V::A(records));
    Ok(V::O(f))
}

/// `domains.list` (`listDomains`): primary first, then the platform's, then custom ones by age.
pub async fn domains_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let env = domain_env()?;
    let t = &super::tables::STORE_DOMAIN;
    // rust-api-ok: the store's few domains (RLS scopes them like TS)
    let rows = query_c(ctx, &format!(r#"{} order by "store_domain"."is_primary" desc, "store_domain"."kind" desc, "store_domain"."created_at" asc"#, t.select()), &[]).await?;
    let keys: Vec<(bool, String, DateTime<Utc>)> = rows.iter().map(|r| (r.get(3), r.get(4), r.get(17))).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two domains sort the same (TS order is not fixed)"));
    }
    Ok(V::A(rows.iter().map(|r| domain_view(r, &env)).collect::<R<Vec<_>>>()?))
}

/// `domains.get`.
pub async fn domains_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_domains_get"), &i)?;
    let id = input["id"].as_str().ok_or_else(|| hand_back("id"))?.to_string();
    let t = &super::tables::STORE_DOMAIN;
    // rust-api-ok: one row by id
    let row = query_opt_c(ctx, &format!(r#"{} where "store_domain"."id" = $1::text::uuid"#, t.select()), &[&id]).await?;
    let Some(row) = row else { return Err(super::kit::not_found("Domain not found")) };
    // TS reads the env after finding the row.
    let env = domain_env()?;
    domain_view(&row, &env)
}

// ---- GST invoices: the bulk bar's PDF check ----------------------------------------------------

/// `gstInvoices.checkBulkPdfs`: of the selection, how many have a PDF and how many are left out.
pub async fn gst_check_bulk_pdfs(ctx: &Ctx<'_>, i: In) -> R<V> {
    let sel = parse_in(zprog!("in_gst_check_bulk_pdfs"), &i)?;
    super::kit_batch4::gst_required(ctx).await?;
    let ids: Vec<String> = if let Some(a) = sel.get("ids").and_then(Value::as_array) {
        a.iter().filter_map(|x| x.as_str().map(String::from)).collect()
    } else {
        let f = In::new(sel.get("filter").cloned().unwrap_or(json!({})));
        let mut s = super::order_where::Sql::default();
        let w = super::kit_batch4::gst_doc_filter(&f, &mut s).map_err(|e| match e {
            Out::Err(_) => hand_back("filter: refused (TS answers)"),
            other => other,
        })?;
        // rust-api-ok: at most 201 ids (the 200 cap + 1 to see a tie at the edge)
        let rows = query_c(ctx, &format!(r#"select "id"::text, coalesce("invoice_date"::text, '') from "invoice" where {w} order by "invoice"."invoice_date" limit 201"#), &s.refs()).await?;
        if rows.len() > 200 && rows[199].get::<_, String>(1) == rows[200].get::<_, String>(1) {
            return Err(hand_back("the 200 cap falls between equal invoice dates"));
        }
        rows.iter().take(200).map(|r| r.get(0)).collect()
    };
    if ids.is_empty() {
        return Ok(V::obj().set("withPdf", 0i64).set("skipped", 0i64).build());
    }
    let r = query_one(
        ctx,
        r#"select count(*) filter (where "source" <> 'external' or "pdf_status" <> 'none')::int8, count(*)::int8 from "invoice" where "invoice"."id"::text = any($1)"#,
        &ids,
    )
    .await?;
    let (with_pdf, all): (i64, i64) = (r.0, r.1);
    Ok(V::obj().set("withPdf", with_pdf).set("skipped", all - with_pdf).build())
}

async fn query_one(ctx: &Ctx<'_>, sql: &str, ids: &Vec<String>) -> R<(i64, i64)> {
    let r = query_opt_c(ctx, sql, &[ids]).await?.ok_or_else(|| hand_back("count"))?;
    Ok((r.get(0), r.get(1)))
}

// ---- WhatsApp Home (api services/whatsapp-stats.service.ts) ------------------------------------

async fn whatsapp_period(ctx: &Ctx<'_>, from: DateTime<Utc>, to: DateTime<Utc>) -> R<V> {
    let c = query_opt_c(
        ctx,
        r#"select count(*) filter (where "notification"."status" = 'sent')::int, count(*) filter (where "notification"."delivery_status" in ('delivered', 'read'))::int, count(*) filter (where "notification"."delivery_status" = 'read')::int, count(*) filter (where "notification"."status" = 'failed' or "notification"."delivery_status" = 'failed')::int from "notification" where ("notification"."channel" = 'whatsapp' and "notification"."created_at" >= $1 and "notification"."created_at" < $2)"#,
        &[&from, &to],
    )
    .await?
    .ok_or_else(|| hand_back("counts"))?;
    let replies: i32 = query_opt_c(
        ctx,
        r#"select count(*)::int from "inbox_message" inner join "inbox_conversation" on "inbox_conversation"."id" = "inbox_message"."conversation_id" where ("inbox_conversation"."channel" = 'whatsapp' and "inbox_message"."sender" = 'shopper' and "inbox_message"."created_at" >= $1 and "inbox_message"."created_at" < $2)"#,
        &[&from, &to],
    )
    .await?
    .map(|r| r.get(0))
    .unwrap_or(0);
    let rec = query_opt_c(
        ctx,
        r#"select coalesce(sum((case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint, count(*)::int from "order" where ("order"."cart_id" in (select "notification"."cart_id" from "notification" where ("notification"."channel" = 'whatsapp' and "notification"."created_at" >= $1 and "notification"."created_at" < $2 and "notification"."template" = 'checkout_recovery' and "notification"."status" = 'sent')) and "order"."status" <> 'draft' and "order"."status" <> 'cancelled' and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise"))"#,
        &[&from, &to],
    )
    .await?
    .ok_or_else(|| hand_back("recovered"))?;
    let n = |i: usize| c.get::<_, i32>(i) as i64;
    Ok(V::obj()
        .set("sent", n(0))
        .set("delivered", n(1))
        .set("read", n(2))
        .set("failed", n(3))
        .set("replies", replies as i64)
        .set("recoveredPaise", rec.get::<_, i64>(0))
        .set("recoveredOrders", rec.get::<_, i32>(1) as i64)
        .build())
}

/// `platformApps.whatsappStats`: the last `days` and the same length before it.
pub async fn whatsapp_stats(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_whatsapp_stats"), &i)?;
    let days = input["days"].as_i64().ok_or_else(|| hand_back("days"))?;
    let to = ms(Utc::now());
    let from = to - Duration::days(days);
    let before = from - Duration::days(days);
    let current = whatsapp_period(ctx, from, to).await?;
    let previous = whatsapp_period(ctx, before, from).await?;
    Ok(V::obj().set("days", days).set("current", current).set("previous", previous).build())
}

// ---- Serial numbers: tracked products (core serials/list.ts trackedVariants) -----------------

/// `serials.listProducts`: products that track serials, the ones with missing serials first.
pub async fn serials_list_products(ctx: &Ctx<'_>, i: In) -> R<V> {
    let f = parse_in(zprog!("in_serials_list_products"), &i)?;
    let search = f.get("search").and_then(Value::as_str).map(|s| super::input::js_trim(s).to_string()).filter(|s| !s.is_empty());
    let missing_only = f.get("missingOnly") == Some(&Value::Bool(true));
    let mut s = super::order_where::Sql::default();
    let sid = s.p(ctx.scope.member.store_id);
    let cond = match search {
        Some(q) => {
            let like = format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
            let p = s.p(like);
            format!("(p.title ilike {p} or v.title ilike {p} or v.sku ilike {p} or v.barcode ilike {p})")
        }
        None => "true".to_string(),
    };
    let tail = if missing_only { "where t.on_hand > t.in_stock" } else { "" };
    let sql = format!( // rust-api-ok: core trackedSql with its search fragment (placeholders only), 200 + 1 rows
        r#"select t.variant_id, t.product_id, t.title, t.variant_title, t.sku, t.on_hand, t.in_stock, t.numbering, lower(t.title), t.position, coalesce(
      (select m.url from media m where m.id = t.media_id),
      (select m.url from product_media pm join media m on m.id = pm.media_id where pm.product_id = t.product_id order by pm.position limit 1)
    ) as image_url
    from (select v.id as variant_id, p.id as product_id, p.title, v.title as variant_title, v.sku, v.position, v.media_id,
      greatest(0, coalesce((select sum(l.on_hand) from inventory_level l where l.variant_id = v.id), 0))::int as on_hand,
      (select count(*) from serial_unit u where u.variant_id = v.id and u.status = 'in_stock')::int as in_stock,
      coalesce(
        (select case when exists (select 1 from serial_number n where n.store_id = u.store_id and n.serial_key = u.serial_key) then 'made' else 'scanned' end
          from serial_unit u where u.variant_id = v.id order by u.created_at desc, u.id desc limit 1),
        (select 'made' from serial_batch b where b.variant_id = v.id limit 1)) as numbering
      from variant v join product p on p.id = v.product_id
      where v.store_id = {sid} and p.track_serials and not p.is_system_test and v.archived_at is null
        and not exists (select 1 from variant_component c where c.variant_id = v.id) and {cond}) t
    {tail}
    order by (t.on_hand > t.in_stock) desc, lower(t.title), t.product_id, t.position
    limit 201"#
    );
    let rows = query_c(ctx, &sql, &s.refs()).await?;
    type Key = (bool, String, uuid::Uuid, i32);
    let keys: Vec<Key> = rows.iter().map(|r| (r.get::<_, i32>(5) > r.get::<_, i32>(6), r.get(8), r.get(1), r.get(9))).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two variants sort the same (TS order is not fixed)"));
    }
    Ok(V::A(
        rows.iter()
            .take(200)
            .map(|r| {
                let (on, ins): (i32, i32) = (r.get(5), r.get(6));
                V::obj()
                    .set("variantId", r.get::<_, uuid::Uuid>(0).to_string())
                    .set("productId", r.get::<_, uuid::Uuid>(1).to_string())
                    .set("title", r.get::<_, String>(2))
                    .set("variantTitle", r.get::<_, String>(3))
                    .set("sku", r.get::<_, Option<String>>(4))
                    .set("imageUrl", r.get::<_, Option<String>>(10))
                    .set("onHand", on as i64)
                    .set("inStock", ins as i64)
                    .set("missing", (on - ins).max(0) as i64)
                    .set("numbering", r.get::<_, Option<String>>(7))
                    .build()
            })
            .collect(),
    ))
}

// ---- GST invoices › Make delivery challan (gst-invoices-challans.ts `plan`) --------------------

/// `CHALLAN_REFUSALS` (plugin-gst-invoices challan-rules.ts).
fn challan_refusal(block: &str) -> &'static str {
    match block {
        "not_open" => "A draft or cancelled order sends nothing, so it gets no delivery challan.",
        "test" => "This is a test order, so it gets no delivery challan.",
        "paid" => "The customer paid for this order. A delivery challan here is only for goods sent free.",
        "invoiced" => "This order already has a GST invoice, and the goods go with that.",
        "has_challan" => "This order already has a delivery challan. Cancel it first to make a new one.",
        "no_goods" => "This order has no goods to send.",
        "not_india" => "A delivery challan needs a delivery address in India.",
        _ => "This order ships from more than one GST number. A delivery challan covers one sender only.",
    }
}

/// `challanBlocks(tx, storeId, [orderId]).get(orderId)`: None = not this store's order.
async fn challan_block(ctx: &Ctx<'_>, order_id: uuid::Uuid) -> R<Option<Option<&'static str>>> {
    let row = query_opt_c(
        ctx,
        r#"select "order"."status", "order"."is_test", "order"."total_paise", "order"."carried_over_paise", "address"."country", exists (select 1 from "invoice" where "invoice"."order_id" = "order"."id" and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued'), exists (select 1 from "delivery_challan" where "delivery_challan"."order_id" = "order"."id" and "delivery_challan"."status" = 'issued'), exists (select 1 from "order_line" where "order_line"."order_id" = "order"."id" and "order_line"."quantity" > 0 and not "order_line"."gift_card"), (select count(distinct "fulfillment_order"."gst_registration_id") from "fulfillment_order" where "fulfillment_order"."order_id" = "order"."id" and "fulfillment_order"."status" <> 'cancelled')::int from "order" left join "address" on "address"."id" = "order"."shipping_address_id" where "order"."store_id" = $1 and "order"."id" = $2"#,
        &[&ctx.scope.member.store_id, &order_id],
    )
    .await?;
    let Some(r) = row else { return Ok(None) };
    let status: String = r.get(0);
    let carried: Option<i32> = r.get(3);
    let country: Option<String> = r.get(4);
    let block = if status == "draft" || status == "cancelled" {
        Some("not_open")
    } else if r.get::<_, bool>(1) {
        Some("test")
    } else if r.get::<_, bool>(5) {
        Some("invoiced")
    } else if r.get::<_, bool>(6) {
        Some("has_challan")
    } else if r.get::<_, i32>(2) > carried.unwrap_or(0) {
        Some("paid")
    } else if !r.get::<_, bool>(7) {
        Some("no_goods")
    } else if country.map(|c| c.to_uppercase()).as_deref() != Some("IN") {
        Some("not_india")
    } else if r.get::<_, i32>(8) > 1 {
        Some("several_gst")
    } else {
        None
    };
    Ok(Some(block))
}

/// `replacedNumber`: through `replacementView(..).isReplacement`, which holds exactly when
/// `replacementBefore(orderId)` finds a link to another order.
async fn replaced_number(ctx: &Ctx<'_>, order_id: uuid::Uuid) -> R<Option<i64>> {
    let saved = query_c(ctx, r#"select "replaces_order_id" from "order_replacement" where "order_id" = $1"#, &[&order_id]).await?;
    let replaces: Option<uuid::Uuid> = match saved.as_slice() {
        [r] => Some(r.get(0)),
        [] => {
            // rust-api-ok: the newest exchange made for this order; two at once hand back
            let rows = query_c(
                ctx,
                r#"select "return_request"."order_id", "return_request"."created_at" from "return_request" inner join "order" on "order"."id" = "return_request"."exchange_order_id" where "return_request"."exchange_order_id" = $1 and "return_request"."exchange_order_id" is not null and "order"."status" not in ('draft', 'cancelled') and "return_request"."order_id" <> "return_request"."exchange_order_id" order by "return_request"."created_at" desc limit 2"#,
                &[&order_id],
            )
            .await?;
            if rows.len() == 2 && ms(rows[0].get(1)) == ms(rows[1].get(1)) && rows[0].get::<_, uuid::Uuid>(0) != rows[1].get::<_, uuid::Uuid>(0) {
                return Err(hand_back("two exchanges for one order at the same time"));
            }
            rows.first().map(|r| r.get(0))
        }
        _ => return Err(hand_back("two saved replacement links for one order")),
    };
    let Some(old) = replaces.filter(|o| *o != order_id) else { return Ok(None) };
    let n = query_opt_c(ctx, r#"select "number" from "order" where "id" = $1 and "store_id" = $2"#, &[&old, &ctx.scope.member.store_id]).await?;
    Ok(n.map(|r| r.get::<_, i32>(0) as i64))
}

/// `gstInvoices.challans.plan`: what "Make delivery challan" starts with.
pub async fn challans_plan(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gst_challans_plan"), &i)?;
    super::kit_batch4::gst_required(ctx).await?;
    let order_id: uuid::Uuid = input["orderId"].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| hand_back("orderId"))?;
    match challan_block(ctx, order_id).await? {
        None => return Err(super::kit::not_found("Order not found")),
        Some(Some(block)) => return Err(super::kit::bad_request(challan_refusal(block))),
        Some(None) => {}
    }
    let settings = super::gst_document::invoice_settings_or_default(ctx).await?;
    let lines = super::gst_document::order_goods_lines(ctx, order_id, &settings).await?;
    let prices: HashMap<uuid::Uuid, f64> = query_c(
        ctx,
        r#"select "order_line"."id", "variant"."price_paise" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" where "order_line"."order_id" = $1"#,
        &[&order_id],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get::<_, Option<i32>>(1).unwrap_or(0) as f64))
    .collect();
    // `suggestedChallanValue`: each line at its price (a free line at its variant's price now),
    // less the GST inside it.
    let suggested = lines.iter().fold(0.0, |a, l| {
        let unit = if l.unit_price != 0.0 { l.unit_price } else { prices.get(&l.order_line_id).copied().unwrap_or(0.0) };
        let gross = unit * l.quantity;
        a + (gross - super::gst_document::inclusive_tax(gross, l.rate))
    });
    if suggested.fract() != 0.0 || !suggested.is_finite() {
        return Err(hand_back("suggested value is not a whole number"));
    }
    let missing: Vec<V> = lines.iter().filter(|l| l.hsn.is_empty()).map(|l| V::from(l.description.clone())).collect();
    let exchange = query_opt_c(ctx, r#"select 1 from "return_request" where "exchange_order_id" = $1 and "kind" = 'exchange' limit 1"#, &[&order_id]).await?.is_some();
    let queued = query_opt_c(
        ctx,
        r#"select "status" from "invoice" where "order_id" = $1 and "kind" = 'tax_invoice' and "status" <> 'cancelled' order by "created_at", "id" limit 1"#,
        &[&order_id],
    )
    .await?
    .is_some_and(|r| r.get::<_, String>(0) == "draft");
    let number = replaced_number(ctx, order_id).await?.filter(|n| *n != 0);
    let reason = match number {
        None => "Goods sent free of charge, not a sale".to_string(),
        Some(n) if exchange => format!("Exchange for order #{n}, not a sale"),
        Some(n) => format!("Free replacement under warranty for order #{n}, not a sale"),
    };
    Ok(V::obj()
        .set("suggestedValuePaise", suggested as i64)
        .set("missingHsn", V::A(missing))
        .set("inInvoiceQueue", queued)
        .set("reason", reason)
        .build())
}

// ---- Cart drawer › Suggestions picked by AI (core cart-upsell/suggestions.ts) -----------------

/// `requireCartUpsell`.
async fn cart_upsell_required(ctx: &Ctx<'_>) -> R<()> {
    if !super::kit_batch4::app_entry(ctx, "cart-upsell").await?.0 {
        return Err(Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, "Install the Cart drawer app first")));
    }
    Ok(())
}

/// JS truthiness of a JSON value.
fn js_truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// A picks / left-out jsonb list as stored; anything not a list of objects with a uuid
/// `productId` hands back (TS would throw or send Postgres a bad uuid).
fn pick_list(v: Option<Value>) -> R<Vec<serde_json::Map<String, Value>>> {
    let Some(Value::Array(xs)) = v else { return Err(hand_back("cart suggestion list is not an array")) };
    xs.into_iter()
        .map(|x| match x {
            Value::Object(o) if o.get("productId").and_then(Value::as_str).is_some_and(|s| s.parse::<uuid::Uuid>().is_ok()) => Ok(o),
            _ => Err(hand_back("cart suggestion pick without a uuid productId")),
        })
        .collect()
}

fn pid(o: &serde_json::Map<String, Value>) -> String {
    o.get("productId").and_then(Value::as_str).unwrap_or_default().to_string()
}

/// `titlesOf`: id → (title, active).
async fn product_titles(ctx: &Ctx<'_>, ids: &[String]) -> R<HashMap<String, (String, bool)>> {
    let mut uniq: Vec<uuid::Uuid> = ids.iter().filter_map(|s| s.parse().ok()).collect();
    uniq.sort();
    uniq.dedup();
    if uniq.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = query_c(ctx, r#"select "id", "title", "status" from "product" where "store_id" = $1 and "id" = any($2)"#, &[&ctx.scope.member.store_id, &uniq]).await?;
    Ok(rows.iter().map(|r| (r.get::<_, uuid::Uuid>(0).to_string(), (r.get::<_, String>(1), r.get::<_, String>(2) == "active"))).collect())
}

/// `productFirstImages`: the first picture by position; equal positions hand back.
async fn first_images(ctx: &Ctx<'_>, ids: &[String]) -> R<HashMap<String, String>> {
    let mut uniq: Vec<uuid::Uuid> = ids.iter().filter_map(|s| s.parse().ok()).collect();
    uniq.sort();
    uniq.dedup();
    if uniq.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = query_c(
        ctx,
        r#"select "product_media"."product_id", "media"."url", "product_media"."position" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where "product_media"."store_id" = $1 and "product_media"."product_id" = any($2) order by "product_media"."product_id", "product_media"."position""#,
        &[&ctx.scope.member.store_id, &uniq],
    )
    .await?;
    let mut out = HashMap::new();
    for (k, r) in rows.iter().enumerate() {
        let id: uuid::Uuid = r.get(0);
        let key = id.to_string();
        if out.contains_key(&key) {
            continue;
        }
        if let Some(next) = rows.get(k + 1) {
            if next.get::<_, uuid::Uuid>(0) == id && next.get::<_, i32>(2) == r.get::<_, i32>(2) {
                return Err(hand_back("two first pictures at one position"));
            }
        }
        out.insert(key, r.get::<_, String>(1));
    }
    Ok(out)
}

const SUGGESTIBLE: &str = r#""product"."status" = 'active' and "product"."is_gift_card" = false and "product"."is_system_test" = false"#;

/// `cartUpsell.listSuggestions`: one tab's products with what the cart offers next to each.
pub async fn cart_list_suggestions(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cart_list_suggestions"), &i)?;
    cart_upsell_required(ctx).await?;
    let tab = input["tab"].as_str().ok_or_else(|| hand_back("tab"))?.to_string();
    let page = input["page"].as_i64().ok_or_else(|| hand_back("page"))?;
    let per = input["perPage"].as_i64().ok_or_else(|| hand_back("perPage"))?;
    let store = &ctx.scope.member.store_id;
    let tab_sql = if tab == "live" { r#""cart_suggestion"."live" is not null"#.to_string() } else { r#""cart_suggestion"."status" = $2"#.to_string() };
    let offset = (page - 1) * per;
    let sql = format!( // rust-api-ok: one page of the tab (TS pages by offset too), suggestible products only
        r#"select "cart_suggestion"."product_id", "cart_suggestion"."picks", "cart_suggestion"."left_out", "cart_suggestion"."check_note", "cart_suggestion"."live", "cart_suggestion"."edited", "product"."title" from "cart_suggestion" inner join "product" on "product"."id" = "cart_suggestion"."product_id" where "cart_suggestion"."store_id" = $1 and {SUGGESTIBLE} and {tab_sql} order by "product"."title" asc, "product"."id" asc limit {per} offset {offset}"#
    );
    let rows = if tab == "live" { query_c(ctx, &sql, &[store]).await? } else { query_c(ctx, &sql, &[store, &tab]).await? };
    let counts = query_opt_c(
        ctx,
        &format!( // rust-api-ok: the four tab counts in one statement
            r#"select (count(*) filter (where "cart_suggestion"."status" = 'to_check'))::int, (count(*) filter (where "cart_suggestion"."status" = 'needs_look'))::int, (count(*) filter (where "cart_suggestion"."status" = 'nothing_fits'))::int, (count(*) filter (where "cart_suggestion"."live" is not null))::int from "cart_suggestion" inner join "product" on "product"."id" = "cart_suggestion"."product_id" where "cart_suggestion"."store_id" = $1 and {SUGGESTIBLE}"#
        ),
        &[store],
    )
    .await?;
    let total: i32 = match (&counts, tab.as_str()) {
        (None, _) => 0,
        (Some(r), "to_check") => r.get(0),
        (Some(r), "needs_look") => r.get(1),
        (Some(r), "nothing_fits") => r.get(2),
        (Some(r), _) => r.get(3),
    };
    let never: std::collections::HashSet<String> = query_c(ctx, r#"select "product_id" from "cart_suggestion_never" where "store_id" = $1"#, &[store])
        .await?
        .iter()
        .map(|r| r.get::<_, uuid::Uuid>(0).to_string())
        .collect();
    struct Shown {
        product_id: String,
        title: String,
        picks: Vec<serde_json::Map<String, Value>>,
        left_out: Vec<serde_json::Map<String, Value>>,
        check: Option<String>,
        live: bool,
        edited: bool,
    }
    let mut shown = Vec::new();
    for r in &rows {
        let live: Option<Value> = r.get::<_, Option<Value>>(4).filter(|v| !v.is_null());
        let is_live = live.is_some();
        let picks = if tab == "live" { pick_list(Some(live.unwrap_or(Value::Array(vec![]))))? } else { pick_list(r.get(1))? };
        shown.push(Shown {
            product_id: r.get::<_, uuid::Uuid>(0).to_string(),
            title: r.get(6),
            picks,
            left_out: pick_list(r.get(2))?,
            check: r.get(3),
            live: is_live,
            edited: r.get(5),
        });
    }
    let ids: Vec<String> = shown.iter().flat_map(|s| s.picks.iter().chain(&s.left_out).map(pid)).collect();
    let titles = product_titles(ctx, &ids).await?;
    let named = |ids: Vec<String>| -> Vec<Value> { ids.iter().filter_map(|id| titles.get(id).map(|t| Value::String(t.0.clone()))).collect() };
    let items: Vec<V> = shown
        .into_iter()
        .map(|s| {
            let sold: Vec<&serde_json::Map<String, Value>> = s.picks.iter().filter(|p| titles.get(&pid(p)).is_some_and(|t| t.1) && !never.contains(&pid(p))).collect();
            let picks: Vec<Value> = sold.iter().map(|p| json!({ "productId": pid(p), "title": titles.get(&pid(p)).map(|t| t.0.clone()).unwrap_or_default() })).collect();
            let in_box = named(s.left_out.iter().filter(|l| l.get("why").and_then(Value::as_str) == Some("in_box")).map(pid).collect());
            let together = named(sold.iter().filter(|p| js_truthy(p.get("together"))).map(|p| pid(p)).collect());
            V::J(json!({
                "productId": s.product_id,
                "title": s.title,
                "status": tab,
                "picks": picks,
                "check": if tab == "live" { None } else { s.check },
                "inBox": in_box,
                "together": together,
                "edited": s.edited,
                "isLive": s.live,
            }))
        })
        .collect();
    Ok(V::obj().set("total", total as i64).set("items", V::A(items)).build())
}

/// `cartUpsell.getSuggestion`: one product's suggestions, with what was left out and why.
pub async fn cart_get_suggestion(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cart_get_suggestion"), &i)?;
    cart_upsell_required(ctx).await?;
    let product_id: uuid::Uuid = input["productId"].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| hand_back("productId"))?;
    let store = &ctx.scope.member.store_id;
    let own = query_opt_c(
        ctx,
        &format!( // rust-api-ok: one product and its (store, product)-unique suggestion row
            r#"select "product"."title", "cart_suggestion"."id", "cart_suggestion"."status", "cart_suggestion"."picks", "cart_suggestion"."left_out", "cart_suggestion"."check_note", "cart_suggestion"."live", "cart_suggestion"."edited" from "product" left join "cart_suggestion" on "cart_suggestion"."product_id" = "product"."id" and "cart_suggestion"."store_id" = $1 where "product"."store_id" = $1 and "product"."id" = $2 and {SUGGESTIBLE}"#
        ),
        &[store, &product_id],
    )
    .await?;
    let Some(own) = own else { return Err(super::kit::not_found("This product is not on sale.")) };
    let has_row = own.get::<_, Option<uuid::Uuid>>(1).is_some();
    let never_rows = query_c(
        ctx,
        r#"select "product"."id", "product"."title", "cart_suggestion_never"."created_at" from "cart_suggestion_never" inner join "product" on "product"."id" = "cart_suggestion_never"."product_id" where "cart_suggestion_never"."store_id" = $1 order by "cart_suggestion_never"."created_at" asc, "product"."title" asc"#,
        &[store],
    )
    .await?;
    for w in never_rows.windows(2) {
        if ms(w[0].get(2)) == ms(w[1].get(2)) && w[0].get::<_, String>(1) == w[1].get::<_, String>(1) {
            return Err(hand_back("two Never suggest products added at once with one title"));
        }
    }
    let never: Vec<(String, String)> = never_rows.iter().map(|r| (r.get::<_, uuid::Uuid>(0).to_string(), r.get::<_, String>(1))).filter(|(id, _)| *id != product_id.to_string()).collect();
    let never_ids: std::collections::HashSet<String> = never.iter().map(|n| n.0.clone()).collect();
    let (status, picks, left_out, check, live, edited) = if has_row {
        (
            Some(own.get::<_, String>(2)),
            pick_list(own.get(3))?,
            pick_list(own.get(4))?,
            own.get::<_, Option<String>>(5),
            own.get::<_, Option<Value>>(6).filter(|v| !v.is_null()).is_some(),
            own.get::<_, bool>(7),
        )
    } else {
        (None, vec![], vec![], None, false, false)
    };
    let ids: Vec<String> = picks.iter().chain(&left_out).map(pid).collect();
    let titles = product_titles(ctx, &ids).await?;
    let mut image_ids = ids.clone();
    image_ids.extend(never_ids.iter().cloned());
    let images = first_images(ctx, &image_ids).await?;
    let offered = |p: &serde_json::Map<String, Value>| titles.get(&pid(p)).is_some_and(|t| t.1) && !never_ids.contains(&pid(p));
    let named = |p: &serde_json::Map<String, Value>| {
        let mut o = p.clone();
        o.insert("title".into(), Value::String(titles.get(&pid(p)).map(|t| t.0.clone()).unwrap_or_default()));
        o.insert("imageUrl".into(), images.get(&pid(p)).map(|u| Value::String(u.clone())).unwrap_or(Value::Null));
        Value::Object(o)
    };
    let mut left: Vec<Value> = left_out.iter().filter(|p| offered(p)).map(named).collect();
    left.extend(never.iter().take(5).map(|(id, title)| {
        json!({ "productId": id, "title": title, "imageUrl": images.get(id), "why": "never", "reason": "" })
    }));
    Ok(V::J(json!({
        "productId": product_id.to_string(),
        "title": own.get::<_, String>(0),
        "status": status,
        "picks": picks.iter().filter(|p| offered(p)).map(named).collect::<Vec<_>>(),
        "leftOut": left,
        "check": check,
        "edited": edited,
        "isLive": live,
        "hasNewer": live && status.as_deref() != Some("live"),
    })))
}
