//! Ask AI change proposals, part B: `proposePriceChange` (actions/price-change.ts),
//! `proposeProductUpdate` (actions/product-update.ts with late-checks.ts `latePatch` /
//! `lateNote`), and core's AI product fields (core/src/ai/product-fields.ts:
//! `productFieldsSnapshot`, `patchProductFields`, `restoreProductFields`), which also serve the
//! undo of `applyProductCopy` (bulk "Write with AI", registry.ts `UNDO_ONLY`). Each write
//! refreshes what TS refreshes: the catalogue outbox rows and the automatic collections.
use super::askai_actions_a::{
    cut, description_from_text, description_text, edit, f, fallback, find_collections, find_products, js_num, js_round, js_trim, line, listed, one_product, preview_row, rupees, s, strs, Executed, Proposal,
    AR, MAX_ITEMS,
};
use super::askai_kit::problem;
use super::kit_writes_a::now as now_ms;
use super::{query_c, query_opt_c, R};
use crate::Ctx;
use serde_json::{json, Map, Value};
use uuid::Uuid;

type Param = Box<dyn tokio_postgres::types::ToSql + Sync + Send>;

/// `syncAutomaticCollections`.
async fn sync_collections(ctx: &Ctx<'_>) -> R<()> {
    let rules = super::collection_sync::load_rules(ctx).await?;
    super::collection_sync::sync(ctx, &rules).await
}

// ---- proposePriceChange ------------------------------------------------------------------------

const MIN: f64 = -50.0;
const MAX: f64 = 100.0;

pub(super) fn price_edit_fields(raw: &Value) -> Vec<Value> {
    vec![edit("percent", "number", raw.get("percent"))]
}

/// `newPrice(before, percent, rounding)`.
fn new_price(before: i64, percent: f64, rounding: &str) -> i64 {
    let raw = before as f64 * (1.0 + percent / 100.0);
    match rounding {
        "none" => js_round(raw).max(100.0) as i64,
        "whole" => js_round(raw / 100.0).max(1.0) as i64 * 100,
        _ => {
            let r = js_round(raw / 100.0);
            let nine = (((r + 1.0) / 10.0).ceil() * 10.0 - 1.0).max(9.0);
            nine as i64 * 100
        }
    }
}

pub(super) async fn price_propose(ctx: &Ctx<'_>, raw: &Value) -> AR<Proposal> {
    let percent = f(raw, "percent").unwrap_or(f64::NAN);
    if !percent.is_finite() || percent == 0.0 || percent < MIN || percent > MAX {
        return Err(problem(format!("The change must be between {}% and +{}%, and not 0.", js_num(MIN), js_num(MAX))));
    }
    let rounding = s(raw, "rounding").unwrap_or("whole");
    // `scopeFilter`.
    let mut wh: Vec<String> = vec![r#""product"."is_system_test" = false"#.into(), r#""product"."status" <> 'archived'"#.into(), r#""variant"."archived_at" is null"#.into()];
    let mut p: Vec<Param> = Vec::new();
    let mut parts: Vec<String> = Vec::new();
    if let Some(name) = s(raw, "collection").filter(|c| !c.is_empty()) {
        let (found, _) = find_collections(ctx, &[name.to_string()]).await?;
        let Some(hit) = found.into_iter().next() else {
            return Err(problem(format!("No collection called \"{name}\". Use listCollections to see them.")));
        };
        let mut members: Vec<Uuid> = query_c(ctx, r#"select "product_id" from "collection_product" where "collection_product"."collection_id" = $1"#, &[&hit.id]).await?.iter().map(|r| r.get(0)).collect();
        members.push(Uuid::nil());
        p.push(Box::new(members));
        wh.push(format!(r#""product"."id" = any(${})"#, p.len()));
        parts.push(format!("collection {}", hit.title));
    }
    if let Some(tag) = s(raw, "tag").filter(|t| !t.is_empty()) {
        let t = js_trim(tag).to_string();
        parts.push(format!("tag \"{t}\""));
        p.push(Box::new(vec![t]));
        wh.push(format!(r#""product"."tags" @> ${}"#, p.len()));
    }
    if let Some(q) = s(raw, "search").map(js_trim).filter(|q| !q.is_empty()) {
        p.push(Box::new(format!("%{}%", q.replace(['%', '_'], ""))));
        wh.push(format!(r#""product"."title" ilike ${}"#, p.len()));
        parts.push(format!("\"{q}\" in the title"));
    }
    let names = strs(raw, "products");
    if !names.is_empty() {
        let (found, missing) = find_products(ctx, &names).await?;
        if !missing.is_empty() {
            let q: Vec<String> = missing.iter().map(|m| format!("\"{m}\"")).collect();
            return Err(problem(format!("No product called {}.", listed(&q, 3))));
        }
        if found.is_empty() {
            // Drizzle's `inArray(column, [])` is `false`.
            wh.push("false".into());
        } else {
            p.push(Box::new(found.iter().map(|x| x.id).collect::<Vec<Uuid>>()));
            wh.push(format!(r#""product"."id" = any(${})"#, p.len()));
        }
        let titles: Vec<String> = found.into_iter().map(|x| x.title).collect();
        parts.push(listed(&titles, 3));
    }
    let scope = if parts.is_empty() { "all products".to_string() } else { parts.join(", ") };
    p.push(Box::new((MAX_ITEMS + 1) as i64));
    let q = format!(
        r#"select "variant"."id", "product"."title", "variant"."title", "variant"."price_paise", "variant"."mrp_paise" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ({}) order by "product"."title" asc, "variant"."position" asc limit ${}"#,
        wh.join(" and "),
        p.len()
    );
    // rust-api-ok: fixed fragments; values are bound
    let rows = query_c(ctx, &q, &super::kit_writes_c::params(&p)).await?;
    if rows.is_empty() {
        return Err(problem(format!("No products found for {scope}.")));
    }
    if rows.len() > MAX_ITEMS {
        return Err(problem(format!(
            "That is more than {MAX_ITEMS} variants. The assistant changes at most {MAX_ITEMS} at once: narrow it to a collection or a tag."
        )));
    }
    let mut capped = 0;
    let mut changes: Vec<(Uuid, String, i64, i64)> = Vec::new();
    let mut titles: Vec<String> = Vec::new();
    for r in &rows {
        let (vid, title, vtitle): (Uuid, String, String) = (r.get(0), r.get(1), r.get(2));
        if !titles.contains(&title) {
            titles.push(title.clone());
        }
        let Some(price) = r.get::<_, Option<i32>>(3).map(i64::from) else { continue };
        let mrp = r.get::<_, Option<i32>>(4).map(i64::from).filter(|m| *m != 0);
        let mut after = new_price(price, percent, rounding);
        if let Some(m) = mrp {
            if after > m {
                after = m;
                capped += 1;
            }
        }
        if after == price {
            continue;
        }
        let label = if !vtitle.is_empty() && vtitle != "Default" { format!("{title} ({vtitle})") } else { title };
        changes.push((vid, label, price, after));
    }
    if changes.is_empty() {
        return Err(problem("None of those prices would change."));
    }
    let n = changes.len();
    let sign = if percent > 0.0 { "+" } else { "" };
    let pct = js_num(percent);
    let noun = if n == 1 { "price" } else { "prices" };
    let rounding_label = match rounding {
        "nine" => "Ends in 9",
        "whole" => "Whole rupees",
        _ => "None",
    };
    let change_json: Vec<Value> = changes.iter().map(|(v, l, b, a)| json!({ "variantId": v.to_string(), "label": l, "before": b, "after": a })).collect();
    let preview_rows: Vec<Value> = changes.iter().take(50).map(|(_, l, b, a)| preview_row(l, &rupees(*b), &rupees(*a))).collect();
    Ok(Proposal {
        summary: format!("Update {n} {noun} {sign}{pct}% ({scope})"),
        resolved: json!({ "percent": super::askai_actions_a::jnum(percent), "changes": change_json }),
        preview: json!({
            "title": format!("Change {n} {noun} by {sign}{pct}%"),
            "lines": [line("Products", format!("{} ({scope})", titles.len())), line("Rounding", rounding_label)],
            "rows": preview_rows,
            "more": n.saturating_sub(50),
            "count": n,
            "undoable": true,
            "notes": if capped > 0 { vec![format!("{capped} would go above their MRP, so they stop at the MRP.")] } else { vec![] },
        }),
    })
}

struct Change {
    json: Value,
    id: Uuid,
    before: i32,
    after: i32,
}

fn changes_of(v: &Value) -> AR<Vec<Change>> {
    let list = v.get("changes").and_then(Value::as_array).ok_or_else(|| fallback("stored changes"))?;
    list.iter()
        .map(|c| {
            let id = s(c, "variantId").and_then(|x| x.parse().ok());
            let b = c.get("before").and_then(Value::as_i64).and_then(|n| i32::try_from(n).ok());
            let a = c.get("after").and_then(Value::as_i64).and_then(|n| i32::try_from(n).ok());
            match (id, b, a) {
                (Some(id), Some(before), Some(after)) => Ok(Change { json: c.clone(), id, before, after }),
                _ => Err(fallback("stored price change TS reads differently")),
            }
        })
        .collect()
}

pub(super) async fn price_execute(ctx: &Ctx<'_>, resolved: &Value) -> AR<Executed> {
    let changes = changes_of(resolved)?;
    let mut applied: Vec<Value> = Vec::new();
    for c in &changes {
        let row = query_opt_c(ctx, r#"update "variant" set "price_paise" = $1 where ("variant"."id" = $2 and "variant"."price_paise" = $3) returning "id""#, &[&c.after, &c.id, &c.before]).await?;
        if row.is_some() {
            applied.push(c.json.clone());
        }
    }
    if !applied.is_empty() {
        sync_collections(ctx).await?;
    }
    let n = applied.len();
    let skipped = changes.len() - n;
    let mut result = Map::new();
    result.insert("updated".into(), json!(n));
    result.insert("skipped".into(), json!(skipped));
    Ok(Executed {
        message: format!(
            "{n} {} updated{}",
            if n == 1 { "price" } else { "prices" },
            if skipped > 0 { format!(" ({skipped} had changed since and were left alone)") } else { String::new() }
        ),
        href: Some("/products".into()),
        result,
        undo: if n > 0 { Some(json!({ "changes": applied })) } else { None },
    })
}

pub(super) async fn price_undo(ctx: &Ctx<'_>, undo: &Value) -> AR<String> {
    let changes = changes_of(undo)?;
    let mut restored = 0usize;
    for c in &changes {
        let row = query_opt_c(ctx, r#"update "variant" set "price_paise" = $1 where ("variant"."id" = $2 and "variant"."price_paise" = $3) returning "id""#, &[&c.before, &c.id, &c.after]).await?;
        if row.is_some() {
            restored += 1;
        }
    }
    if restored > 0 {
        sync_collections(ctx).await?;
    }
    let left = changes.len() - restored;
    Ok(format!(
        "Old prices put back on {restored} {}{}",
        if restored == 1 { "variant" } else { "variants" },
        if left > 0 { format!(" ({left} had been changed again since and were left alone)") } else { String::new() }
    ))
}

// ---- product fields (core/src/ai/product-fields.ts) --------------------------------------------

/// `ProductFieldsSnapshot` as JSON, one per product found (RLS: the store's own only).
pub(super) async fn snapshots(ctx: &Ctx<'_>, ids: &[Uuid]) -> AR<Vec<Value>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let ids = ids.to_vec();
    let rows = query_c(
        ctx,
        r#"select "id", "title", "description", "seo_title", "seo_description", "seo_keywords", "tags" from "product" where "product"."id" = any($1)"#,
        &[&ids],
    )
    .await?;
    let photos = query_c(ctx, r#"select "product_id", "media_id" from "product_media" where "product_media"."product_id" = any($1) order by "product_media"."position" asc"#, &[&ids]).await?;
    let media_ids: Vec<Uuid> = photos.iter().map(|r| r.get(1)).collect();
    let alts: Vec<(Uuid, Option<String>)> = if media_ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "id", "alt" from "media" where "media"."id" = any($1)"#, &[&media_ids]).await?.iter().map(|r| (r.get(0), r.get(1))).collect()
    };
    let list = |r: &tokio_postgres::Row, i: usize| -> AR<Vec<String>> {
        let v: Option<Vec<Option<String>>> = r.try_get(i).map_err(|_| fallback("product text list"))?;
        v.unwrap_or_default().into_iter().map(|x| x.ok_or_else(|| fallback("null inside a product text list"))).collect()
    };
    let mut out = Vec::new();
    for r in &rows {
        let pid: Uuid = r.get(0);
        let media_alt: Vec<Value> = photos
            .iter()
            .filter(|ph| ph.get::<_, Uuid>(0) == pid)
            .map(|ph| {
                let mid: Uuid = ph.get(1);
                let alt = alts.iter().find(|(id, _)| *id == mid).and_then(|(_, a)| a.clone());
                json!({ "mediaId": mid.to_string(), "alt": alt })
            })
            .collect();
        out.push(json!({
            "productId": pid.to_string(),
            "title": r.get::<_, String>(1),
            "description": r.get::<_, Option<Value>>(2).unwrap_or(Value::Null),
            "seoTitle": r.get::<_, Option<String>>(3),
            "seoDescription": r.get::<_, Option<String>>(4),
            "seoKeywords": list(r, 5)?,
            "tags": list(r, 6)?,
            "mediaAlt": media_alt,
        }));
    }
    Ok(out)
}

fn opt_text(v: &Value) -> AR<Option<String>> {
    match v {
        Value::Null => Ok(None),
        Value::String(t) => Ok(Some(t.clone())),
        _ => Err(fallback("product field not text")),
    }
}

fn opt_list(v: &Value) -> AR<Option<Vec<String>>> {
    match v {
        Value::Null => Ok(None),
        Value::Array(a) => a.iter().map(|x| x.as_str().map(String::from).ok_or_else(|| fallback("product list item not text"))).collect::<AR<Vec<_>>>().map(Some),
        _ => Err(fallback("product field not a list")),
    }
}

/// `patchProductFields`: each product's fields written (`writeFields`), then the catalogue
/// outbox rows, then the automatic collections when tags were sent. How many were found.
pub(super) async fn patch_fields(ctx: &Ctx<'_>, patches: &[(Uuid, Map<String, Value>)]) -> AR<usize> {
    let mut changed: Vec<String> = Vec::new();
    for (pid, patch) in patches {
        let mut sets: Vec<String> = Vec::new();
        let mut p: Vec<Param> = Vec::new();
        for (key, col) in [("title", "title"), ("description", "description"), ("seoTitle", "seo_title"), ("seoDescription", "seo_description"), ("seoKeywords", "seo_keywords"), ("tags", "tags")] {
            let Some(v) = patch.get(key) else { continue };
            match key {
                "description" => p.push(Box::new(if v.is_null() { None } else { Some(v.clone()) })),
                "seoKeywords" | "tags" => p.push(Box::new(opt_list(v)?)),
                _ => p.push(Box::new(opt_text(v)?)),
            }
            sets.push(format!(r#""{col}" = ${}"#, p.len()));
        }
        let found = if sets.is_empty() {
            query_opt_c(ctx, r#"select "id" from "product" where "product"."id" = $1"#, &[pid]).await?
        } else {
            p.push(Box::new(now_ms()));
            sets.push(format!(r#""updated_at" = ${}"#, p.len()));
            p.push(Box::new(*pid));
            let q = format!(r#"update "product" set {} where "product"."id" = ${} returning "id""#, sets.join(", "), p.len());
            // rust-api-ok: column names from the fixed list above; values are bound
            query_opt_c(ctx, &q, &super::kit_writes_c::params(&p)).await?
        };
        if found.is_none() {
            continue;
        }
        if let Some(Value::Array(alts)) = patch.get("mediaAlt").filter(|m| m.as_array().is_some_and(|a| !a.is_empty())) {
            let own: Vec<Uuid> = query_c(ctx, r#"select "media_id" from "product_media" where "product_media"."product_id" = any($1) order by "product_media"."position" asc"#, &[&vec![*pid]]).await?.iter().map(|r| r.get(0)).collect();
            for a in alts {
                let mid: Uuid = s(a, "mediaId").and_then(|x| x.parse().ok()).ok_or_else(|| fallback("stored media id"))?;
                if !own.contains(&mid) {
                    continue;
                }
                let alt = opt_text(a.get("alt").unwrap_or(&Value::Null))?;
                super::exec_c(ctx, r#"update "media" set "alt" = $1 where "media"."id" = $2"#, &[&alt, &mid]).await?;
            }
        }
        changed.push(pid.to_string());
    }
    super::kit_writes_c::note_products(ctx, &changed).await?;
    if patches.iter().any(|(_, p)| p.contains_key("tags")) {
        sync_collections(ctx).await?;
    }
    Ok(changed.len())
}

/// `restoreProductFields`: products put back the way their snapshots saw them.
async fn restore_fields(ctx: &Ctx<'_>, undo: &Value) -> AR<usize> {
    let list = undo.get("snapshots").and_then(Value::as_array).ok_or_else(|| fallback("stored snapshots"))?;
    let mut patches = Vec::new();
    for snap in list {
        let mut m = snap.as_object().cloned().ok_or_else(|| fallback("stored snapshot"))?;
        let pid: Uuid = m.shift_remove("productId").and_then(|v| v.as_str().and_then(|x| x.parse().ok())).ok_or_else(|| fallback("stored snapshot product id"))?;
        patches.push((pid, m));
    }
    patch_fields(ctx, &patches).await
}

/// `applyProductCopy`'s undo (registry.ts `UNDO_ONLY`).
pub(super) async fn product_copy_undo(ctx: &Ctx<'_>, undo: &Value) -> AR<String> {
    let n = restore_fields(ctx, undo).await?;
    if n == 0 {
        return Err(problem("Those products no longer exist."));
    }
    Ok(if n == 1 { "Previous text put back on 1 product".into() } else { format!("Previous text put back on {n} products") })
}

// ---- proposeProductUpdate ---------------------------------------------------------------------------

const TEXT_FIELDS: [(&str, &str); 4] = [("title", "title"), ("description", "description"), ("seoTitle", "search title"), ("seoDescription", "search description")];

pub(super) fn product_update_edit_fields(raw: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    for (key, kind) in [("title", "text"), ("description", "textarea"), ("seoTitle", "text"), ("seoDescription", "textarea")] {
        if raw.get(key).is_some() {
            out.push(edit(key, kind, raw.get(key)));
        }
    }
    out
}

fn tag_list(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect()).unwrap_or_default()
}

/// Unique items, first seen first (`[...new Set(list)]`).
fn uniq(list: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for x in list {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    out
}

pub(super) async fn product_update_propose(ctx: &Ctx<'_>, raw: &Value) -> AR<Proposal> {
    let name = s(raw, "product").unwrap_or("");
    let found = one_product(ctx, name).await?;
    let snaps = snapshots(ctx, &[found.id]).await?;
    let Some(now) = snaps.into_iter().next() else {
        return Err(problem(format!("No product called \"{name}\".")));
    };
    let now_title = s(&now, "title").unwrap_or("").to_string();
    let now_seo_title = s(&now, "seoTitle").map(String::from);
    let now_seo_desc = s(&now, "seoDescription").map(String::from);
    let now_desc = now.get("description").cloned().unwrap_or(Value::Null);
    let now_tags = tag_list(now.get("tags"));
    let mut patch = Map::new();
    let mut before = Map::new();
    let mut delta: Option<Value> = None;
    let mut rows: Vec<(String, Value)> = Vec::new();
    if let Some(t) = s(raw, "title").filter(|t| !t.is_empty() && *t != now_title) {
        patch.insert("title".into(), json!(t));
        before.insert("title".into(), json!(now_title));
        rows.push(("Title".into(), preview_row("Title", &now_title, t)));
    }
    if let Some(d) = s(raw, "description").filter(|d| !js_trim(d).is_empty()) {
        let doc = description_from_text(d);
        let was = cut(&description_text(&now_desc), 400)?;
        let will = cut(&description_text(&doc), 400)?;
        patch.insert("description".into(), doc);
        before.insert("description".into(), now_desc.clone());
        rows.push(("Description".into(), preview_row("Description", if was.is_empty() { "—" } else { &was }, &will)));
    }
    if let Some(t) = s(raw, "seoTitle").filter(|t| !t.is_empty() && Some(*t) != now_seo_title.as_deref()) {
        let v = cut(t, 70)?;
        patch.insert("seoTitle".into(), json!(v));
        before.insert("seoTitle".into(), json!(now_seo_title));
        rows.push(("Search title".into(), preview_row("Search title", now_seo_title.as_deref().unwrap_or("—"), &v)));
    }
    if let Some(t) = s(raw, "seoDescription").filter(|t| !t.is_empty() && Some(*t) != now_seo_desc.as_deref()) {
        let v = cut(t, 160)?;
        patch.insert("seoDescription".into(), json!(v));
        before.insert("seoDescription".into(), json!(now_seo_desc));
        rows.push(("Search description".into(), preview_row("Search description", now_seo_desc.as_deref().unwrap_or("—"), &v)));
    }
    let add = strs(raw, "addTags");
    let remove_raw = strs(raw, "removeTags");
    if !add.is_empty() || !remove_raw.is_empty() {
        let remove = uniq(remove_raw.iter().map(|t| t.to_lowercase()));
        let kept: Vec<String> = now_tags.iter().filter(|t| !remove.contains(&t.to_lowercase())).cloned().collect();
        let have: Vec<String> = kept.iter().map(|t| t.to_lowercase()).collect();
        let added: Vec<String> = uniq(add.iter().map(|t| t.to_lowercase())).into_iter().filter(|t| !have.contains(t)).collect();
        let tags: Vec<String> = kept.iter().cloned().chain(added.iter().cloned()).take(50).collect();
        if tags.join("|") != now_tags.join("|") {
            let was = now_tags.join(", ");
            let will = tags.join(", ");
            patch.insert("tags".into(), json!(tags));
            delta = Some(json!({ "add": added, "remove": remove }));
            rows.push(("Tags".into(), preview_row("Tags", if was.is_empty() { "—" } else { &was }, if will.is_empty() { "—" } else { &will })));
        }
    }
    if rows.is_empty() {
        return Err(problem("That would not change anything on the product."));
    }
    let fields = rows.iter().map(|(l, _)| l.to_lowercase()).collect::<Vec<_>>().join(", ");
    let mut resolved = json!({ "productId": found.id.to_string(), "title": found.title, "patch": patch, "before": before });
    if let Some(d) = delta {
        resolved["tags"] = d;
    }
    Ok(Proposal {
        summary: format!("Update {}: {fields}", found.title),
        resolved,
        preview: json!({
            "title": format!("Update {}", found.title),
            "lines": [line("Product", found.title.clone())],
            "rows": rows.into_iter().map(|(_, r)| r).collect::<Vec<_>>(),
            "more": 0,
            "count": 1,
            "undoable": true,
            "notes": [],
        }),
    })
}

/// late-checks.ts `canonical`: JSON with object keys sorted (numbers as JS writes them).
fn canonical(v: &Value) -> String {
    fn sorted(v: &Value) -> Value {
        match v {
            Value::Object(o) => {
                let mut keys: Vec<&String> = o.keys().collect();
                keys.sort();
                Value::Object(keys.into_iter().map(|k| (k.clone(), sorted(&o[k]))).collect())
            }
            Value::Array(a) => Value::Array(a.iter().map(sorted).collect()),
            other => super::askai_actions_a::norm_json(other),
        }
    }
    serde_json::to_string(&sorted(v)).unwrap_or_default()
}

/// `latePatch`: each text field only while it holds its proposed-time value; tags as a delta.
fn late_patch(resolved: &Value, now: &Value) -> (Map<String, Value>, Vec<String>, Vec<String>, Vec<String>) {
    let empty = Map::new();
    let patch = resolved.get("patch").and_then(Value::as_object).unwrap_or(&empty);
    let before = resolved.get("before").filter(|b| !b.is_null());
    let (mut out, mut applied, mut edited, mut already) = (Map::new(), Vec::new(), Vec::new(), Vec::new());
    for (key, label) in TEXT_FIELDS {
        let Some(proposed) = patch.get(key) else { continue };
        let current = canonical(now.get(key).unwrap_or(&Value::Null));
        if current == canonical(proposed) {
            already.push(label.to_string());
        } else if before.is_none() || current == canonical(before.and_then(|b| b.get(key)).unwrap_or(&Value::Null)) {
            out.insert(key.into(), proposed.clone());
            applied.push(label.to_string());
        } else {
            edited.push(label.to_string());
        }
    }
    if let Some(proposed_tags) = patch.get("tags").filter(|t| !t.is_null()) {
        let now_tags = tag_list(now.get("tags"));
        let tags: Vec<String> = match resolved.get("tags").filter(|t| !t.is_null()) {
            Some(d) => {
                let remove: Vec<String> = tag_list(d.get("remove")).iter().map(|t| t.to_lowercase()).collect();
                let kept: Vec<String> = now_tags.iter().filter(|t| !remove.contains(&t.to_lowercase())).cloned().collect();
                let have: Vec<String> = kept.iter().map(|t| t.to_lowercase()).collect();
                kept.iter().cloned().chain(tag_list(d.get("add")).into_iter().filter(|t| !have.contains(&t.to_lowercase()))).take(50).collect()
            }
            None => tag_list(Some(proposed_tags)),
        };
        if tags.join("|") == now_tags.join("|") {
            already.push("tags".into());
        } else {
            out.insert("tags".into(), json!(tags));
            applied.push("tags".into());
        }
    }
    (out, applied, edited, already)
}

/// `lateNote(edited, already)`.
fn late_note(edited: &[String], already: &[String]) -> String {
    let mut parts = Vec::new();
    if !edited.is_empty() {
        parts.push(format!("{} {} edited after this was proposed", listed(edited, 4), if edited.len() == 1 { "was" } else { "were" }));
    }
    if !already.is_empty() {
        parts.push(format!("{} already {}", listed(already, 4), if already.len() == 1 { "matches" } else { "match" }));
    }
    parts.join("; ")
}

pub(super) async fn product_update_execute(ctx: &Ctx<'_>, resolved: &Value) -> AR<Executed> {
    let pid: Uuid = s(resolved, "productId").and_then(|x| x.parse().ok()).ok_or_else(|| fallback("stored productId"))?;
    let title = s(resolved, "title").unwrap_or("").to_string();
    let snaps = snapshots(ctx, &[pid]).await?;
    let Some(now) = snaps.first() else { return Err(problem("That product no longer exists.")) };
    let (patch, applied, edited, already) = late_patch(resolved, now);
    if applied.is_empty() {
        return Err(problem(format!("Nothing was changed on {title}: {}. Ask again to start from the current text.", late_note(&edited, &already))));
    }
    patch_fields(ctx, &[(pid, patch)]).await?;
    let note = late_note(&edited, &already);
    let kept = if note.is_empty() { String::new() } else { format!(" ({} only: {note})", listed(&applied, 4)) };
    let mut result = Map::new();
    result.insert("productId".into(), json!(pid.to_string()));
    Ok(Executed { message: format!("{title} updated{kept}"), href: Some(format!("/products/{pid}")), result, undo: Some(json!({ "snapshots": snaps })) })
}

pub(super) async fn product_update_undo(ctx: &Ctx<'_>, undo: &Value) -> AR<String> {
    let n = restore_fields(ctx, undo).await?;
    if n == 0 {
        return Err(problem("That product no longer exists."));
    }
    Ok(if n == 1 { "Previous text put back".into() } else { format!("Previous text put back on {n} products") })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prices() {
        assert_eq!(new_price(199900, 5.0, "whole"), 209900);
        assert_eq!(new_price(199900, 5.0, "nine"), 209900);
        assert_eq!(new_price(199900, -10.0, "nine"), 179900);
        assert_eq!(new_price(199950, 0.1, "none"), 200150);
        assert_eq!(new_price(150, -50.0, "none"), 100);
    }

    #[test]
    fn late() {
        let resolved = json!({ "patch": { "title": "B", "seoTitle": "S" }, "before": { "title": "A", "seoTitle": null } });
        let now = json!({ "title": "A", "seoTitle": "edited", "tags": [] });
        let (patch, applied, edited, already) = late_patch(&resolved, &now);
        assert_eq!(patch.len(), 1);
        assert_eq!(applied, vec!["title"]);
        assert_eq!(edited, vec!["search title"]);
        assert!(already.is_empty());
        assert_eq!(late_note(&edited, &already), "search title was edited after this was proposed");
        assert_eq!(canonical(&json!({ "b": 1.0, "a": [ { "d": 2, "c": "x" } ] })), r#"{"a":[{"c":"x","d":2}],"b":1}"#);
    }
}
