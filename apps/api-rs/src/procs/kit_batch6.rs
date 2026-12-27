//! Kit batch 6 (bulk round, 26 Dec): the shared-service and simple reads left after batch 5:
//! the store with its live theme (`store.current`, ThemeSchema through zparse with `z.url()` on
//! the url crate), a theme's section packs, "My sections", the Shopify importer's problem
//! groups, one AI action, the affiliate programs and the order menu's app actions.
use super::kit::{self, id};
use super::tables::{AFFILIATE_PROGRAM, AI_ACTION, STORE};
use super::zparse::{parse_or, safe_parse};
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn precondition(msg: &'static str) -> Out {
    Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, msg))
}

/// `store.apps` through `parseAppsSettings`.
pub(super) async fn apps_settings(ctx: &Ctx<'_>) -> R<Value> {
    let row = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    parse_or(zprog!("apps_settings"), &raw, &json!({})).map_err(hand_back)
}

// ---- Themes --------------------------------------------------------------------------------

const EMI_EMBED: &str = "emi-pay-later/Offers";

/// `parseTheme(raw)`: ThemeSchema, else `defaultTheme`.
pub(super) fn parse_theme(raw: &Value) -> R<Value> {
    match safe_parse(zprog!("theme_settings"), raw).map_err(hand_back)? {
        Some(v) => Ok(v),
        None => Ok(konst!("default_theme").clone()),
    }
}

/// `templateEmiHint(sections)`: a MainProduct section with `showEmiHint: true`.
fn template_emi_hint(sections: &Value) -> bool {
    sections.get("content").and_then(Value::as_array).is_some_and(|xs| {
        xs.iter().any(|s| s.get("type").and_then(Value::as_str) == Some("MainProduct") && s.get("props").and_then(|p| p.get("showEmiHint")) == Some(&Value::Bool(true)))
    })
}

/// JS truthiness of a JSON value.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `carryEmi` + `withCarriedEmi`: old EMI switches carried into the unsaved EMI embed.
pub(super) async fn carry_emi(ctx: &Ctx<'_>, theme_id: &uuid::Uuid, mut settings: Value) -> R<Value> {
    if truthy(settings.get("appEmbeds").and_then(|a| a.get(EMI_EMBED))) {
        return Ok(settings);
    }
    let row = query_opt_c(
        ctx,
        r#"select "sections" from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."template" = 'product' and "theme_template"."suffix" = '')"#,
        &[theme_id],
    )
    .await?;
    let hint = row.and_then(|r| r.get::<_, Option<Value>>(0)).is_some_and(|s| template_emi_hint(&s));
    let on_cards = settings.get("cards").and_then(|c| c.get("showEmi")) == Some(&Value::Bool(true));
    if !hint && !on_cards {
        return Ok(settings);
    }
    let Some(embeds) = settings.get_mut("appEmbeds").and_then(Value::as_object_mut) else {
        return Err(hand_back("theme without an appEmbeds object"));
    };
    // `{ ...appEmbeds, [EMI_EMBED]: … }`: an existing (falsy) key keeps its place.
    embeds.insert(EMI_EMBED.into(), json!({ "enabled": true, "settings": { "underPrice": hint, "onCards": on_cards } }));
    Ok(settings)
}

/// `liveThemeSettings`: the live theme's settings (EMI carried), else the legacy `store.theme`.
pub(super) async fn live_theme_settings(ctx: &Ctx<'_>, legacy: &Value) -> R<Value> {
    let row = query_opt_c(ctx, r#"select "id", "settings" from "theme" where "theme"."role" = 'main'"#, &[]).await?;
    match row {
        Some(r) => {
            let tid: uuid::Uuid = r.get(0);
            let raw: Value = r.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
            let parsed = parse_theme(&raw)?;
            carry_emi(ctx, &tid, parsed).await
        }
        None => parse_theme(legacy),
    }
}

/// `store.current`: the store without its secret-holding columns, the live theme, the member's role.
pub async fn store_current(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: one row by id
    let row = query_opt_c(ctx, &format!(r#"{} where "store"."id" = $1"#, STORE.select()), &[&ctx.scope.member.store_id]).await?;
    let Some(r) = row else { return Ok(V::Null) };
    let legacy: Value = r.get::<_, Option<Value>>("theme").unwrap_or(Value::Null);
    let hidden = ["payments", "notifications", "shipping", "storage", "loginProviders", "apps"];
    let mut f: Vec<(String, V)> = STORE.fields(&r).into_iter().filter(|(k, _)| !hidden.contains(&k.as_str())).collect();
    let theme = live_theme_settings(ctx, &legacy).await?;
    super::put(&mut f, "theme", V::J(theme));
    super::put(&mut f, "role", V::S(ctx.scope.member.role.clone()));
    Ok(V::O(f))
}

const THEME_PACK_IDS: [&str; 2] = ["zero-drift", "blocks"];

/// `[...new Set(packs.filter(isPack))]`.
pub(super) fn packs_of(list: &[Value]) -> Vec<V> {
    let mut out: Vec<&str> = Vec::new();
    for p in list.iter().filter_map(Value::as_str) {
        if THEME_PACK_IDS.contains(&p) && !out.contains(&p) {
            out.push(p);
        }
    }
    out.into_iter().map(|p| V::S(p.to_string())).collect()
}

/// `themes.packs` (`themePacksOf`): the theme's own list, else the store-level one.
pub async fn theme_packs(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let tid = id(&i.uuid("id")?)?;
    let row = query_opt_c(ctx, r#"select "settings" from "theme" where "theme"."id" = $1"#, &[&tid]).await?;
    let Some(r) = row else { return Err(kit::not_found("Theme not found")) };
    let settings: Value = r.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    // parseOwnThemePacks: any object (arrays too); `themePacks` must be an array.
    if let Some(list) = settings.as_object().and_then(|o| o.get("themePacks")).and_then(Value::as_array) {
        return Ok(V::A(packs_of(list)));
    }
    let apps = apps_settings(ctx).await?;
    // CoreEntrySchema: an object entry, else nothing.
    let packs = apps.get("settings").and_then(|s| s.get("core")).and_then(Value::as_object).and_then(|o| o.get("themePacks")).and_then(Value::as_array);
    Ok(V::A(packs.map(|l| packs_of(l)).unwrap_or_default()))
}

/// `isStoredBlock`: a string `type` and an object `props` (arrays count) with a string `id`.
fn is_stored_block(v: &Value) -> bool {
    v.get("type").is_some_and(Value::is_string)
        && match v.get("props") {
            Some(Value::Object(p)) => p.get("id").is_some_and(Value::is_string),
            _ => false,
        }
}

/// `hasLiquidSection`: a LiquidSection stored block at any depth.
fn has_liquid_section(v: &Value) -> bool {
    match v {
        Value::Array(xs) => xs.iter().any(has_liquid_section),
        Value::Object(o) => (is_stored_block(v) && v.get("type").and_then(Value::as_str) == Some("LiquidSection")) || o.values().any(has_liquid_section),
        _ => false,
    }
}

/// `themes.customSections.list` (`listCustomSections`), filtered for one theme when given.
pub async fn custom_sections_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let theme = i.opt_uuid("themeId")?;
    let row = query_opt_c(ctx, r#"select "preferences" -> 'customSections' from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let list: Vec<Value> = raw
        .as_array()
        .map(|xs| {
            xs.iter()
                .filter(|s| s.get("id").is_some_and(Value::is_string) && s.get("name").is_some_and(Value::is_string) && s.get("block").is_some_and(is_stored_block))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let Some(theme) = theme else { return Ok(V::A(list.into_iter().map(V::J).collect())) };
    let tid = id(&theme)?;
    let imported = query_opt_c(ctx, r#"select "id" from "theme_import" where "theme_import"."theme_id" = $1 limit $2"#, &[&tid, &1i64]).await?.is_some();
    let kept = list.into_iter().filter(|s| {
        if !has_liquid_section(&s["block"]) {
            return true;
        }
        match s.get("themeId") {
            // `s.themeId ? s.themeId === theme.id : theme.imported`
            Some(t) if truthy(Some(t)) => t.as_str() == Some(theme.as_str()),
            _ => imported,
        }
    });
    Ok(V::A(kept.map(V::J).collect()))
}

// ---- Shopify importer ----------------------------------------------------------------------

/// `causeOf`.
fn cause_of(kind: Option<&str>, source_id: Option<&str>, m: &str) -> &'static str {
    let lower = m.to_ascii_lowercase();
    if ["storage isn't writable", "eacces", "erofs", "enospc", "permission denied"].iter().any(|p| lower.contains(p)) {
        return "storage";
    }
    if m.contains("Shopify did not allow reading this") {
        return "scope";
    }
    if m.contains("already belongs to an order placed in this store") {
        return "order_number";
    }
    let image = regex::Regex::new(r"^Image [^\n\r\u{2028}\u{2029}]*not copied|^Image was not copied").expect("image");
    if kind == Some("media") || image.is_match(m) {
        return "image";
    }
    if kind == Some("file") {
        return "file";
    }
    // JS truthiness: an empty source id is no record.
    if source_id.is_some_and(|s| !s.is_empty()) {
        return "record";
    }
    "note"
}

/// `s.slice(0, n)` in UTF-16 units; a cut through a surrogate pair hands back.
fn js_slice(s: &str, n: usize) -> R<String> {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return Ok(s.to_string());
    }
    String::from_utf16(&units[..n]).map_err(|_| hand_back("sample cut through a surrogate pair"))
}

/// `shopifyImport.issueGroups` (`issueGroups`): a run's problems grouped by cause.
pub async fn shopify_issue_groups(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let run = id(&i.uuid("runId")?)?;
    if !apps_installed(ctx).await?.iter().any(|a| a == "shopify-import") {
        return Err(precondition("Install the Shopify importer first"));
    }
    // rust-api-ok: one import run's problems, as issueGroups reads them (no order, same as TS)
    let rows = query_c(ctx, r#"select "resource", "kind", "source_id", "message" from "shopify_import_issue" where "shopify_import_issue"."run_id" = $1"#, &[&run]).await?;
    struct G {
        key: String,
        cause: &'static str,
        resources: Vec<String>,
        count: i64,
        problems: i64,
        records: Vec<String>,
        sample: String,
    }
    let mut groups: Vec<G> = Vec::new();
    for r in &rows {
        let resource: String = r.get(0);
        let kind: Option<String> = r.get(1);
        let source: Option<String> = r.get(2);
        let message: String = r.get(3);
        let cause = cause_of(kind.as_deref(), source.as_deref(), &message);
        let key = if cause == "storage" || cause == "scope" { cause.to_string() } else { format!("{cause}:{resource}") };
        let at = match groups.iter().position(|g| g.key == key) {
            Some(i) => i,
            None => {
                groups.push(G { key, cause, resources: vec![], count: 0, problems: 0, records: vec![], sample: js_slice(&message, 300)? });
                groups.len() - 1
            }
        };
        let g = &mut groups[at];
        g.count += 1;
        if !g.resources.contains(&resource) {
            g.resources.push(resource.clone());
        }
        let Some(src) = source.filter(|s| !s.is_empty()) else { continue };
        g.problems += 1;
        let rec = format!("{resource}:{src}");
        if !g.records.contains(&rec) {
            g.records.push(rec);
        }
    }
    groups.sort_by(|a, b| b.count.cmp(&a.count));
    Ok(V::A(
        groups
            .into_iter()
            .map(|g| {
                let fix = match g.cause {
                    "storage" => V::S("/content/files/storage".into()),
                    "scope" => V::S("/apps/shopify-import/connect".into()),
                    _ => V::Null,
                };
                V::obj()
                    .set("cause", g.cause)
                    .set("resources", V::A(g.resources.into_iter().map(V::S).collect()))
                    .set("count", g.count)
                    .set("retryable", g.records.len() as i64)
                    .set("retryableProblems", g.problems)
                    .set("sample", g.sample)
                    .set("fixHref", fix)
                    .build()
            })
            .collect(),
    ))
}

async fn apps_installed(ctx: &Ctx<'_>) -> R<Vec<String>> {
    kit::installed(ctx).await
}

// ---- AI action -----------------------------------------------------------------------------

/// `ai.action` (`getAction` → `viewOf`). A proposal still open needs its tool's edit fields
/// (`definition.editFields`, per tool in TS): that one hands back.
pub async fn ai_action(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let aid = id(&i.uuid("id")?)?;
    // rust-api-ok: one row by id
    let row = query_opt_c(ctx, &format!(r#"{} where "ai_action"."id" = $1"#, AI_ACTION.select()), &[&aid]).await?;
    let Some(r) = row else { return Err(kit::not_found("That AI action was not found.")) };
    action_view(ctx, &r).await
}

/// `viewOf` for one `ai_action` row (its asker's name read by id).
pub(super) async fn action_view(ctx: &Ctx<'_>, r: &tokio_postgres::Row) -> R<V> {
    let f = AI_ACTION.fields(r);
    let get = |k: &str| super::field(&f, k).clone();
    let raw_status: String = r.get("status");
    let expires: chrono::DateTime<chrono::Utc> = r.get("expires_at");
    let status = if raw_status == "proposed" && expires <= chrono::Utc::now() { "expired".to_string() } else { raw_status.clone() };
    let input: Value = r.get::<_, Option<Value>>("input").unwrap_or(Value::Null);
    if status == "proposed" && truthy(input.get("raw")) {
        return Err(hand_back("open proposal: edit fields come from the tool's definition"));
    }
    let result: Value = r.get::<_, Option<Value>>("result").unwrap_or(Value::Null);
    let outcome = |k: &str| -> V {
        match result.as_object().and_then(|o| o.get(k)) {
            None | Some(Value::Null) => V::Null,
            Some(v) => V::J(v.clone()),
        }
    };
    let undo_set = r.get::<_, Option<Value>>("undo").is_some_and(|v| !v.is_null());
    let user: String = r.get("user_id");
    let name = query_opt_c(ctx, r#"select "name", "email" from "user" where "user"."id" = $1"#, &[&user]).await?;
    let requested_by = match name {
        None => V::Null,
        Some(n) => {
            let nm: Option<String> = n.get(0);
            let trimmed = nm.as_deref().map(super::input::js_trim).unwrap_or("");
            if trimmed.is_empty() {
                super::cell(&n, 1)
            } else {
                V::S(trimmed.to_string())
            }
        }
    };
    let confirmed = result.as_object().and_then(|o| o.get("confirmedAi")) == Some(&Value::Bool(true));
    Ok(V::obj()
        .set("id", get("id"))
        .set("tool", get("tool"))
        .set("source", get("source"))
        .set("status", status)
        .set("summary", get("summary"))
        .set("preview", get("preview"))
        .set("editable", V::A(vec![]))
        .set("flagged", get("flagged"))
        .set("error", get("error"))
        .set("message", outcome("message"))
        .set("href", outcome("href"))
        .set("canUndo", raw_status == "executed" && undo_set)
        .set("by", outcome("by"))
        .set("confirmedAi", confirmed)
        .set("requestedBy", requested_by)
        .set("requestedById", get("userId"))
        .set("needsApprover", get("needsApprover"))
        .set("permission", get("permission"))
        .set("createdAt", get("createdAt"))
        .set("expiresAt", get("expiresAt"))
        .set("executedAt", get("executedAt"))
        .set("undoneAt", get("undoneAt"))
        .set("undoMessage", outcome("undoMessage"))
        .build())
}

// ---- Affiliates ----------------------------------------------------------------------------

/// `affiliates.programs.list` (`listPrograms`): every program with its affiliate count, the
/// default first. A store with no default program yet hands back (TS makes it on first use).
pub async fn affiliate_programs(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::kit_batch3::affiliates_program(ctx).await?;
    let fallback = query_opt_c(ctx, r#"select "id"::text from "affiliate_program" where ("affiliate_program"."store_id" = $1 and "affiliate_program"."is_default" = true)"#, &[&ctx.scope.member.store_id]).await?;
    let Some(fallback) = fallback.map(|r| r.get::<_, String>(0)) else {
        return Err(hand_back("no default program yet (TS creates it)"));
    };
    // The last column is the sort key: rows with the same archive time and name have no fixed
    // order in TS either.
    let n = AFFILIATE_PROGRAM.cols.len();
    let cols: Vec<&str> = AFFILIATE_PROGRAM.cols.iter().map(|(_, e)| *e).collect();
    let sql = format!(
        // rust-api-ok: the store's programs (settings-sized), as listPrograms reads them; the columns are the generated table list
        r#"select {}, coalesce("affiliate_program"."archived_at"::text, '') || '|' || "affiliate_program"."name" from "affiliate_program" order by "affiliate_program"."archived_at" asc, "affiliate_program"."name" asc"#,
        cols.join(", ")
    );
    let rows = query_c(ctx, &sql, &[]).await?;
    let keys: Vec<String> = rows.iter().map(|r| r.get::<_, String>(n)).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two programs share archive time and name"));
    }
    // rust-api-ok: one count per program
    let counts = query_c(ctx, r#"select "program_id"::text, count(*)::int from "affiliate" group by "affiliate"."program_id""#, &[]).await?;
    let counts: Vec<(Option<String>, i64)> = counts.iter().map(|r| (r.get::<_, Option<String>>(0), r.get::<_, i32>(1) as i64)).collect();
    let mut out: Vec<(bool, V)> = Vec::new();
    for r in &rows {
        let mut f: Vec<(String, V)> = AFFILIATE_PROGRAM.fields(r);
        let pid: uuid::Uuid = r.get("id");
        let pid = pid.to_string();
        let raw = r.get::<_, Option<Value>>("rules").filter(|v| !v.is_null()).unwrap_or(json!({}));
        let rules = parse_or(zprog!("program_rules"), &raw, &json!({})).map_err(hand_back)?;
        super::put(&mut f, "rules", V::J(rules));
        let n: i64 = counts.iter().filter(|(p, _)| p.as_deref() == Some(pid.as_str()) || (p.is_none() && pid == fallback)).map(|(_, c)| c).sum();
        super::put(&mut f, "affiliates", n);
        let is_default: bool = r.get("is_default");
        out.push((is_default, V::O(f)));
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(V::A(out.into_iter().map(|(_, v)| v).collect()))
}

// ---- Apps ----------------------------------------------------------------------------------

/// `apps.orderActions` (`storeOrderActions`), as `orders.listPage` already serves it.
pub async fn order_actions(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::orders::store_order_actions(ctx).await
}
