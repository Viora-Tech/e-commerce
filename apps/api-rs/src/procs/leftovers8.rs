//! Leftovers round 8 (29 Dec, unswept): applying a bulk "Write with AI" run, and the Cart drawer
//! app's Suggestions page state.
//!
//! - `ai.applyBulk` (routers/ai.ts → core ai/jobs.ts `applyAiJobItems`): the ready items read,
//!   each stored suggestion parsed like `ProductCopySchema.safeParse` + `clampProductCopy` and
//!   `parseSuggestedKeywords` (packages/ai product-writer/schema.ts, seo-keywords/schema.ts), the
//!   patch built like `patchFromSuggestion` (`descriptionFromCopy(copy, true)`, `mergeKeywords`,
//!   `newTags`, the photos' alt text), written through askai_actions_b's `patch_fields` (the
//!   catalogue outbox rows, automatic collections when tags change), the items marked applied,
//!   and one executed `ai_action` with the products' snapshots as its undo.
//! - `cartUpsell.getSuggestions` (services/cart-suggestions.service.ts `suggestionsState`): the
//!   switches, whether AI is on (`aiModel('bulkWriter')` = a provider is configured) and the
//!   feature switch, the Never suggest list, the latest run with what it left over, the tab
//!   counts, and whether the live cart uses the picks (`cartUse`).
//!
//! Hands back: any input Zod might refuse, a stored suggestion whose clamp would cut an emoji in
//! half (JS keeps a lone surrogate), a malformed AI environment or the offline mock model (as
//! ai_client's `provider`), and what the reused helpers hand back.
//! Still on TS: `cartUpsell.estimateSuggestions` and `cartUpsell.pickSuggestions` (the credit
//! estimate needs `suggestionShop`, the prompt's token sizes and the model price; worker-rs has a
//! copy for the `added` run in jobs/cart_suggestions/estimate.rs, not yet shared with api-rs).
use super::askai_kit::ActErr;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use serde_json::{json, Map, Value};
use uuid::Uuid;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[("ai.applyBulk", spec("products.write", true)), ("cartUpsell.getSuggestions", spec("discounts.read", false))];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "ai.applyBulk" => apply_bulk(ctx, i).await,
        "cartUpsell.getSuggestions" => get_suggestions(ctx).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn zod(why: &str) -> Out {
    back(format!("input: {why} (TS gives the Zod error)"))
}

fn act(e: ActErr) -> Out {
    match e {
        ActErr::Out(o) => o,
        ActErr::Problem(m) => back(format!("product fields: {m}")),
    }
}

// ---- JS string helpers (UTF-16 like JS) ---------------------------------------------------------

fn is_ws(c: char) -> bool {
    super::askai_actions_a::is_js_ws(c)
}

fn trim(s: &str) -> &str {
    s.trim_matches(is_ws)
}

/// `s.replace(/\s+/g, ' ')`.
fn collapse(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut gap = false;
    for c in s.chars() {
        if is_ws(c) {
            if !gap {
                out.push(' ');
            }
            gap = true;
        } else {
            out.push(c);
            gap = false;
        }
    }
    out
}

type Cut<T> = Result<T, String>;

/// `s.slice(0, n)` in UTF-16 units; a cut through a surrogate pair is refused.
fn u16_slice(u: &[u16], n: usize) -> Cut<String> {
    String::from_utf16(&u[..n.min(u.len())]).map_err(|_| "a cut through an emoji".to_string())
}

/// product-writer/schema.ts `cut`.
fn cut(text: &str, max: usize) -> Cut<String> {
    let clean = trim(&collapse(text)).to_string();
    let u: Vec<u16> = clean.encode_utf16().collect();
    if u.len() <= max {
        return Ok(clean);
    }
    let slice = &u[..max];
    let space = slice.iter().rposition(|&c| c == b' ' as u16);
    let kept = match space {
        Some(sp) if sp as f64 > max as f64 * 0.6 => u16_slice(slice, sp)?,
        _ => u16_slice(slice, max)?,
    };
    Ok(trim(&kept).to_string())
}

fn strings(v: Option<&Value>) -> Option<Vec<String>> {
    v?.as_array()?.iter().map(|x| x.as_str().map(str::to_string)).collect()
}

struct Copy {
    intro: String,
    highlights: Vec<String>,
    closing: String,
    specs_title: String,
    specs: Vec<(String, String)>,
    seo_title: String,
    seo_description: String,
    tags: Vec<String>,
    alt_texts: Vec<String>,
}

/// `ProductCopySchema.safeParse(raw)` then `clampProductCopy`; Ok(None) when it does not parse.
fn parse_copy(raw: &Value) -> Cut<Option<Copy>> {
    let Some(o) = raw.as_object() else { return Ok(None) };
    let s = |k: &str| o.get(k).and_then(Value::as_str).map(str::to_string);
    let (Some(intro), Some(highlights), Some(closing), Some(specs_title), Some(seo_title), Some(seo_description), Some(tags), Some(alt)) =
        (s("intro"), strings(o.get("highlights")), s("closing"), s("specsTitle"), s("seoTitle"), s("seoDescription"), strings(o.get("tags")), strings(o.get("altTexts")))
    else {
        return Ok(None);
    };
    let Some(specs_raw) = o.get("specs").and_then(Value::as_array) else { return Ok(None) };
    let mut specs_in = Vec::new();
    for sp in specs_raw {
        match (sp.get("label").and_then(Value::as_str), sp.get("value").and_then(Value::as_str)) {
            (Some(l), Some(v)) if sp.is_object() => specs_in.push((l.to_string(), v.to_string())),
            _ => return Ok(None),
        }
    }
    let mut tag_list: Vec<String> = Vec::new();
    for t in &tags {
        let c = cut(&t.to_lowercase(), 30)?;
        if !c.is_empty() && !tag_list.contains(&c) {
            tag_list.push(c);
        }
    }
    tag_list.truncate(10);
    let mut hl = Vec::new();
    for h in &highlights {
        let c = cut(h, 160)?;
        if !c.is_empty() {
            hl.push(c);
        }
    }
    hl.truncate(6);
    let mut specs = Vec::new();
    for (l, v) in &specs_in {
        let (l, v) = (cut(l, 40)?, cut(v, 80)?);
        if !l.is_empty() && !v.is_empty() {
            specs.push((l, v));
        }
    }
    specs.truncate(8);
    let mut alt_texts = Vec::new();
    for a in &alt {
        let c = cut(a, 125)?;
        if !c.is_empty() {
            alt_texts.push(c);
        }
    }
    alt_texts.truncate(3);
    Ok(Some(Copy {
        intro: cut(&intro, 900)?,
        highlights: hl,
        closing: cut(&closing, 300)?,
        specs_title: cut(&specs_title, 40)?,
        specs,
        seo_title: cut(&seo_title, 70)?,
        seo_description: cut(&seo_description, 160)?,
        tags: tag_list,
        alt_texts,
    }))
}

// ---- description.ts `descriptionFromCopy` ----------------------------------------------------------

fn block(ty: &str, children: Vec<Value>, extra: Value) -> Value {
    let mut o = json!({ "type": ty, "format": "", "indent": 0, "version": 1, "direction": null, "children": children });
    if let (Some(m), Value::Object(e)) = (o.as_object_mut(), extra) {
        m.extend(e);
    }
    o
}

fn text(value: &str, format: i64) -> Value {
    json!({ "type": "text", "text": value, "format": format, "detail": 0, "mode": "normal", "style": "", "version": 1 })
}

fn paragraph(value: &str) -> Value {
    block("paragraph", vec![text(value, 0)], json!({ "textFormat": 0, "textStyle": "" }))
}

fn bullet_list(items: Vec<Vec<Value>>) -> Value {
    let children = items.into_iter().enumerate().map(|(i, c)| block("listitem", c, json!({ "value": i + 1 }))).collect();
    block("list", children, json!({ "listType": "bullet", "start": 1, "tag": "ul" }))
}

fn description_from_copy(c: &Copy, with_specs: bool) -> Value {
    let mut nodes = Vec::new();
    if !c.intro.is_empty() {
        nodes.push(paragraph(&c.intro));
    }
    if !c.highlights.is_empty() {
        nodes.push(bullet_list(c.highlights.iter().map(|h| vec![text(h, 0)]).collect()));
    }
    if !c.closing.is_empty() {
        nodes.push(paragraph(&c.closing));
    }
    if with_specs && !c.specs.is_empty() {
        let title = if c.specs_title.is_empty() { "Key specs" } else { &c.specs_title };
        nodes.push(block("heading", vec![text(title, 0)], json!({ "tag": "h3" })));
        nodes.push(bullet_list(c.specs.iter().map(|(l, v)| vec![text(&format!("{l}: "), 1), text(v, 0)]).collect()));
    }
    json!({ "root": block("root", nodes, json!({})) })
}

/// `newTags`: suggested tags the product does not have yet (case-insensitive).
fn new_tags(current: &[String], suggested: &[String]) -> Vec<String> {
    let have: Vec<String> = current.iter().map(|t| trim(t).to_lowercase()).collect();
    suggested.iter().filter(|t| !have.contains(&trim(t).to_lowercase())).cloned().collect()
}

// ---- seo-keywords/schema.ts ---------------------------------------------------------------------------

struct Kw {
    keyword: String,
    primary: bool,
}

/// `parseSuggestedKeywords(raw.keywords)` for a truthy object `raw`; None when absent or empty.
fn parse_keywords(raw: &Value) -> Option<Vec<Kw>> {
    let list = raw.as_object()?.get("keywords")?.as_array()?;
    let mut out = Vec::new();
    for k in list {
        let o = k.as_object()?;
        let keyword = o.get("keyword")?.as_str()?.to_string();
        if !matches!(o.get("intent")?.as_str()?, "buy" | "compare" | "info") {
            return None;
        }
        let primary = o.get("primary")?.as_bool()?;
        match o.get("seen") {
            None | Some(Value::Bool(_)) => {}
            Some(_) => return None,
        }
        out.push(Kw { keyword, primary });
    }
    (!out.is_empty()).then_some(out)
}

const QUOTES_LEAD: &[char] = &['"', '\'', '“', '”', '‘', '’'];
const QUOTES_TAIL: &[char] = &['"', '\'', '“', '”', '‘', '’', '.', ',', ';', ':', '!', '?'];

/// `normaliseKeyword`.
fn normalise_keyword(raw: &str) -> Cut<String> {
    let c = collapse(raw);
    let c = trim(&c).trim_start_matches(QUOTES_LEAD).trim_end_matches(QUOTES_TAIL);
    let clean = trim(c).to_lowercase();
    let u: Vec<u16> = clean.encode_utf16().collect();
    if u.len() <= 60 {
        return Ok(clean);
    }
    let slice = &u[..60];
    let kept = match slice.iter().rposition(|&x| x == b' ' as u16) {
        Some(sp) if sp > 0 => u16_slice(slice, sp)?,
        _ => u16_slice(slice, 60)?,
    };
    Ok(trim(&kept).to_string())
}

/// `mergeKeywords(current, picked)`: `keywordList(picked)` added one by one with `addKeyword`.
fn merge_keywords(current: &[String], picked: &[Kw]) -> Cut<Vec<String>> {
    let mut ordered: Vec<&Kw> = picked.iter().filter(|k| k.primary).collect();
    ordered.extend(picked.iter().filter(|k| !k.primary));
    let mut list: Vec<String> = Vec::new();
    for k in ordered {
        let n = normalise_keyword(&k.keyword)?;
        if !n.is_empty() && !list.contains(&n) {
            list.push(n);
        }
    }
    list.truncate(10);
    let mut out = current.to_vec();
    for raw in list {
        let k = normalise_keyword(&raw)?;
        if !k.is_empty() && !out.contains(&k) && out.len() < 10 {
            out.push(k);
        }
    }
    Ok(out)
}

// ---- ai.applyBulk -------------------------------------------------------------------------------------

const BULK_MAX: usize = 200;
const BULK_WRITE_FIELDS: [&str; 5] = ["description", "seo", "tags", "altText", "keywords"];

fn uuid_list(o: &Map<String, Value>, k: &str, max: usize) -> R<Vec<Uuid>> {
    match o.get(k) {
        Some(Value::Array(a)) if !a.is_empty() && a.len() <= max => a
            .iter()
            .map(|v| v.as_str().filter(|s| super::kit_writes_a::is_uuid(s)).and_then(|s| Uuid::parse_str(s).ok()).ok_or_else(|| zod(k)))
            .collect(),
        _ => Err(zod(k)),
    }
}

fn str_list(v: &Value, k: &str) -> Vec<String> {
    v.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

/// `patchFromSuggestion(copy, keywords, fields, current)`.
fn patch_from(copy: Option<&Copy>, keywords: Option<&[Kw]>, fields: &[String], current: &Value) -> Cut<Map<String, Value>> {
    let has = |f: &str| fields.iter().any(|x| x == f);
    let mut patch = Map::new();
    if let Some(k) = keywords.filter(|k| has("keywords") && !k.is_empty()) {
        patch.insert("seoKeywords".into(), json!(merge_keywords(&str_list(current, "seoKeywords"), k)?));
    }
    let Some(copy) = copy else { return Ok(patch) };
    if has("description") {
        patch.insert("description".into(), description_from_copy(copy, true));
    }
    if has("seo") {
        if !copy.seo_title.is_empty() {
            patch.insert("seoTitle".into(), json!(copy.seo_title));
        }
        if !copy.seo_description.is_empty() {
            patch.insert("seoDescription".into(), json!(copy.seo_description));
        }
    }
    if has("tags") {
        let tags = str_list(current, "tags");
        let added = new_tags(&tags, &copy.tags);
        if !added.is_empty() {
            let mut all = tags;
            all.extend(added);
            patch.insert("tags".into(), json!(all));
        }
    }
    if has("altText") && !copy.alt_texts.is_empty() {
        let media = current.get("mediaAlt").and_then(Value::as_array).cloned().unwrap_or_default();
        let alts: Vec<Value> = media
            .iter()
            .take(copy.alt_texts.len())
            .enumerate()
            .map(|(i, m)| json!({ "mediaId": m.get("mediaId").cloned().unwrap_or(Value::Null), "alt": copy.alt_texts.get(i).map(|a| Value::String(a.clone())).unwrap_or_else(|| m.get("alt").cloned().unwrap_or(Value::Null)) }))
            .collect();
        patch.insert("mediaAlt".into(), Value::Array(alts));
    }
    Ok(patch)
}

async fn apply_bulk(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = i.raw().as_object().ok_or_else(|| zod("not an object"))?;
    let job = match o.get("jobId") {
        Some(Value::String(s)) if super::kit_writes_a::is_uuid(s) => Uuid::parse_str(s).map_err(|_| zod("jobId"))?,
        _ => return Err(zod("jobId")),
    };
    let item_ids = uuid_list(o, "itemIds", BULK_MAX)?;
    let fields: Vec<String> = match o.get("fields") {
        Some(Value::Array(a)) if !a.is_empty() && a.len() <= BULK_WRITE_FIELDS.len() => {
            a.iter().map(|v| v.as_str().filter(|s| BULK_WRITE_FIELDS.contains(s)).map(str::to_string).ok_or_else(|| zod("fields"))).collect::<R<_>>()?
        }
        _ => return Err(zod("fields")),
    };
    let out = apply(ctx, job, &item_ids, &fields).await?;
    record_change(ctx, "ai.applyBulk", &i, &out).await;
    Ok(out)
}

/// `applyAiJobItems`.
async fn apply(ctx: &Ctx<'_>, job: Uuid, item_ids: &[Uuid], fields: &[String]) -> R<V> {
    let none = || V::obj().set("applied", 0i64).set("actionId", V::Null).build();
    let ids = item_ids.to_vec();
    let items: Vec<(Uuid, Uuid, Option<Value>)> = query_c(
        ctx,
        r#"select "id", "product_id", "suggestion" from "ai_job_item" where ("ai_job_item"."job_id" = $1 and "ai_job_item"."id" = any($2) and "ai_job_item"."status" = 'ready')"#,
        &[&job, &ids],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1), r.get(2)))
    .collect();
    let product_ids: Vec<Uuid> = items.iter().map(|x| x.1).collect();
    let snaps = super::askai_actions_b::snapshots(ctx, &product_ids).await.map_err(act)?;
    let mut patches: Vec<(Uuid, Map<String, Value>)> = Vec::new();
    for (_, pid, suggestion) in &items {
        let raw = suggestion.clone().unwrap_or(Value::Null);
        let copy = parse_copy(&raw).map_err(|w| back(format!("suggestion: {w}")))?;
        let keywords = parse_keywords(&raw);
        let pid_s = pid.to_string();
        let before = snaps.iter().find(|s| s.get("productId").and_then(Value::as_str) == Some(pid_s.as_str()));
        if let (true, Some(before)) = (copy.is_some() || keywords.is_some(), before) {
            let patch = patch_from(copy.as_ref(), keywords.as_deref(), fields, before).map_err(|w| back(format!("suggestion: {w}")))?;
            patches.push((*pid, patch));
        }
    }
    if patches.is_empty() {
        return Ok(none());
    }
    let applied = super::askai_actions_b::patch_fields(ctx, &patches).await.map_err(act)? as i64;
    let all: Vec<Uuid> = items.iter().map(|x| x.0).collect();
    let at = super::kit_writes_a::now();
    exec_c(ctx, r#"update "ai_job_item" set "status" = 'applied', "updated_at" = $1 where "ai_job_item"."id" = any($2)"#, &[&at, &all]).await?;
    let patched: Vec<Uuid> = patches.iter().map(|p| p.0).collect();
    let titles: Vec<String> = query_c(ctx, r#"select "title" from "product" where "product"."id" = any($1) limit $2"#, &[&patched, &5i64]).await?.iter().map(|r| r.get(0)).collect();
    let summary = if applied == 1 { "Write with AI: applied to 1 product".to_string() } else { format!("Write with AI: applied to {applied} products") };
    let input = json!({ "jobId": job.to_string(), "itemIds": item_ids.iter().map(Uuid::to_string).collect::<Vec<_>>(), "fields": fields });
    let after = fields.join(", ");
    let preview = json!({
        "rows": titles.iter().map(|t| json!({ "label": t, "before": "", "after": after })).collect::<Vec<_>>(),
        "more": (patches.len() as i64 - titles.len() as i64).max(0),
    });
    let result = json!({ "applied": applied });
    let kept: Vec<Value> = snaps.iter().filter(|s| patches.iter().any(|p| s.get("productId").and_then(Value::as_str) == Some(p.0.to_string().as_str()))).cloned().collect();
    let undo = json!({ "kind": "productFields", "snapshots": kept });
    let user = ctx.session.user_id.clone();
    let row = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            r#"insert into "ai_action" ("id", "store_id", "user_id", "source", "tool", "status", "summary", "input", "preview", "result", "undo", "approved_by", "approved_at", "executed_at", "expires_at") values ({NEW_ID_SQL}, $1, $2, 'bulkWriter', 'applyProductCopy', 'executed', $3, $4, $5, $6, $7, $2, $8, $8, $8) returning "id""#
        ),
        &[&ctx.scope.member.store_id, &user, &summary, &input, &preview, &result, &undo, &at],
    )
    .await?;
    let action = row.map(|r| V::S(r.get::<_, Uuid>(0).to_string())).unwrap_or(V::Null);
    Ok(V::obj().set("applied", applied).set("actionId", action).build())
}

// ---- cartUpsell.getSuggestions --------------------------------------------------------------------------

const SUGGESTIBLE: &str = r#""product"."status" = 'active' and "product"."is_gift_card" = false and "product"."is_system_test" = false"#;

/// `leftOver(ctx).length`: products whose latest pick failed or was skipped, not kept.
async fn left_over(ctx: &Ctx<'_>) -> R<i64> {
    let q = format!(
        // rust-api-ok: SUGGESTIBLE is a fixed fragment
        r#"select count(*)::int from (select distinct on ("ai_job_item"."product_id") "ai_job_item"."product_id", "ai_job_item"."status" from "ai_job_item" inner join "ai_job" on "ai_job"."id" = "ai_job_item"."job_id" where "ai_job"."kind" = 'cartSuggestions' order by "ai_job_item"."product_id", "ai_job"."created_at" desc) "latest" inner join "product" on "product"."id" = "latest"."product_id" left join "cart_suggestion" on "cart_suggestion"."product_id" = "product"."id" where ("latest"."status" in ('failed', 'skipped') and {SUGGESTIBLE} and ("cart_suggestion"."id" is null or not ("cart_suggestion"."live" is not null or "cart_suggestion"."edited" = true)))"#
    );
    Ok(query_opt_c(ctx, &q, &[]).await?.map(|r| i64::from(r.get::<_, i32>(0))).unwrap_or(0))
}

/// `latestSuggestionRun`.
async fn latest_run(ctx: &Ctx<'_>) -> R<V> {
    let Some(j) = query_opt_c(
        ctx,
        r#"select "id", "options", "status", "total", "done", "failed", "error", "finished_at" from "ai_job" where "ai_job"."kind" = 'cartSuggestions' order by "ai_job"."created_at" desc limit 1"#,
        &[],
    )
    .await?
    else {
        return Ok(V::Null);
    };
    let status: String = j.get(2);
    let live = status == "queued" || status == "running";
    let options: Value = j.get(1);
    let scope = match options.get("scope") {
        Some(Value::String(s)) => V::S(s.clone()),
        None => return Err(back("run options without scope (TS leaves it out)")),
        Some(other) => V::from(other.clone()),
    };
    let left = if live { 0 } else { left_over(ctx).await? };
    Ok(V::obj()
        .set("id", j.get::<_, Uuid>(0).to_string())
        .set("scope", scope)
        .set("status", status)
        .set("total", super::cell(&j, 3))
        .set("done", super::cell(&j, 4))
        .set("failed", super::cell(&j, 5))
        .set("left", left)
        .set("error", super::cell(&j, 6))
        .set("finishedAt", super::cell(&j, 7))
        .build())
}

/// `parseFeatureToggles(features).bulkWriter`: on unless stored as exactly false.
fn bulk_writer_on(features: &Value) -> bool {
    features.get("bulkWriter") != Some(&Value::Bool(false))
}

async fn get_suggestions(ctx: &Ctx<'_>) -> R<V> {
    let entry = super::kit_writes_apps1::require(ctx, "cart-upsell", "Install the Cart drawer app first").await?;
    let (parts, _) = super::kit_writes_apps1::parse_cart_settings(Some(&entry))?;
    let switches = parts.get("suggestions").cloned().ok_or_else(|| back("suggestion switches"))?;
    let (_, features, _, _) = super::ai_client::ai_settings(ctx).await?;
    let ai = if super::ai_client::provider()?.is_none() {
        "ai_off"
    } else if bulk_writer_on(&features) {
        "ready"
    } else {
        "feature_off"
    };
    let never: Vec<V> = query_c(
        ctx,
        r#"select "product"."id", "product"."title" from "cart_suggestion_never" inner join "product" on "product"."id" = "cart_suggestion_never"."product_id" order by "cart_suggestion_never"."created_at" asc, "product"."title" asc"#,
        &[],
    )
    .await?
    .iter()
    .map(|r| V::obj().set("id", r.get::<_, Uuid>(0).to_string()).set("title", r.get::<_, String>(1)).build())
    .collect();
    let run = latest_run(ctx).await?;
    let c = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: SUGGESTIBLE is a fixed fragment
            r#"select (count(*) filter (where "cart_suggestion"."status" = 'to_check'))::int, (count(*) filter (where "cart_suggestion"."status" = 'needs_look'))::int, (count(*) filter (where "cart_suggestion"."status" = 'nothing_fits'))::int, (count(*) filter (where "cart_suggestion"."live" is not null))::int from "cart_suggestion" inner join "product" on "product"."id" = "cart_suggestion"."product_id" where {SUGGESTIBLE}"#
        ),
        &[],
    )
    .await?;
    let n = |k: usize| c.as_ref().map(|r| i64::from(r.get::<_, i32>(k))).unwrap_or(0);
    let counts = V::obj().set("to_check", n(0)).set("needs_look", n(1)).set("nothing_fits", n(2)).set("live", n(3)).build();
    // `cartUse`.
    let (a, _) = super::kit_writes_apps3::rows(ctx).await?;
    let live = match a.and_then(|d| d.live).filter(|v| !v.is_null()) {
        Some(raw) => super::kit_writes_apps3::parse_config(&raw)?,
        None => None,
    };
    let cart = match live {
        None => "not_live",
        Some(cfg) => {
            let on = cfg.get("sections").and_then(Value::as_array).and_then(|s| s.iter().find(|x| x.get("key").and_then(Value::as_str) == Some("upsells"))).and_then(|x| x.get("enabled")).and_then(Value::as_bool).unwrap_or(false);
            if !on {
                "off"
            } else if cfg.pointer("/upsells/mode").and_then(Value::as_str) == Some("manual") {
                "manual"
            } else {
                "used"
            }
        }
    };
    Ok(V::obj()
        .set("ai", ai)
        .set("switches", V::from(switches))
        .set("never", V::A(never))
        .set("run", run)
        .set("counts", counts)
        .set("cart", cart)
        .set("asOf", super::kit_writes_a::now())
        .build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cuts_like_js() {
        assert_eq!(cut("  a \n b  ", 10).unwrap(), "a b");
        assert_eq!(cut("hello world again", 12).unwrap(), "hello world");
        assert_eq!(cut("abcdefghijkl", 5).unwrap(), "abcde");
        // A space too early (not past 60%) keeps the hard cut.
        assert_eq!(cut("ab cdefghij", 8).unwrap(), "ab cdefg");
        assert!(cut("😀😀", 1).is_err());
    }

    #[test]
    fn keywords() {
        assert_eq!(normalise_keyword("  \"Gaming  Mouse!\" ").unwrap(), "gaming mouse");
        let picked = vec![Kw { keyword: "b one".into(), primary: false }, Kw { keyword: "A Two".into(), primary: true }];
        assert_eq!(merge_keywords(&[], &picked).unwrap(), vec!["a two", "b one"]);
        assert_eq!(merge_keywords(&["x".into(), "b one".into()], &picked).unwrap(), vec!["x", "b one", "a two"]);
        assert!(parse_keywords(&json!({ "keywords": [] })).is_none());
        assert!(parse_keywords(&json!({ "keywords": [{ "keyword": "a", "intent": "nope", "primary": true }] })).is_none());
        assert_eq!(parse_keywords(&json!({ "keywords": [{ "keyword": "a", "intent": "buy", "primary": true }] })).map(|k| k.len()), Some(1));
        assert!(parse_keywords(&json!([1])).is_none());
    }

    #[test]
    fn copy_and_patch() {
        let raw = json!({
            "intro": "Fast mouse.", "highlights": ["Light", ""], "closing": "", "specsTitle": "",
            "specs": [{ "label": "Weight", "value": "50 g" }], "seoTitle": "Mouse", "seoDescription": "",
            "tags": ["Gaming", "gaming", "New"], "altTexts": ["Top view"]
        });
        let c = parse_copy(&raw).unwrap().unwrap();
        assert_eq!(c.tags, vec!["gaming", "new"]);
        assert_eq!(c.highlights, vec!["Light"]);
        let d = description_from_copy(&c, true);
        let kids = d["root"]["children"].as_array().unwrap();
        assert_eq!(kids.len(), 4);
        assert_eq!(kids[2]["children"][0]["text"], "Key specs");
        assert_eq!(kids[3]["children"][0]["children"][0]["text"], "Weight: ");
        assert_eq!(kids[3]["children"][0]["children"][0]["format"], 1);
        let current = json!({ "tags": ["Gaming"], "seoKeywords": [], "mediaAlt": [{ "mediaId": "m1", "alt": null }, { "mediaId": "m2", "alt": "x" }] });
        let fields: Vec<String> = ["seo", "tags", "altText"].iter().map(|s| s.to_string()).collect();
        let p = patch_from(Some(&c), None, &fields, &current).unwrap();
        assert_eq!(p["seoTitle"], "Mouse");
        assert!(p.get("seoDescription").is_none());
        assert_eq!(p["tags"], json!(["Gaming", "new"]));
        assert_eq!(p["mediaAlt"], json!([{ "mediaId": "m1", "alt": "Top view" }]));
        assert!(parse_copy(&json!({ "intro": "x" })).unwrap().is_none());
    }

    #[test]
    fn routes() {
        assert_eq!(ROUTES.len(), 2);
        assert!(ROUTES.iter().any(|(p, s)| *p == "ai.applyBulk" && s.write));
        assert!(ROUTES.iter().any(|(p, s)| *p == "cartUpsell.getSuggestions" && !s.write));
    }
}
