//! Writes, group A (settings, content, SEO): blog, pages, redirects, menus' settings, policies,
//! a message switch, pre-order settings, the admin accent. Each input is read by the procedure's
//! own Zod program (`zod/in_*.json`, `tools/zod_input.ts`); anything Zod refuses, any case TS
//! would crash on (a taken unique handle, a missing foreign row) and anything outside the safe
//! ASCII subset of TS's text rules hands the call back before a row is written. Every success
//! writes the `store_activity` row `recordChange` writes.
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{encode, RpcError, V};
use super::zparse::safe_parse;
use crate::{konst, zprog, Ctx};
use serde_json::{json, Map, Value};
use std::sync::OnceLock;
use tokio_postgres::types::ToSql;

type Param = Box<dyn ToSql + Sync + Send>;

pub(super) fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// The procedure's input after its Zod program, or a hand-back (TS answers Zod's own 400).
pub(super) fn parse_in(prog: &Value, i: &In) -> R<Value> {
    match safe_parse(prog, i.raw()) {
        Ok(Some(v)) => Ok(v),
        Ok(None) => Err(back("input: zod refuses (TS answers)")),
        Err(w) => Err(back(format!("input: {w}"))),
    }
}

pub(super) fn is_uuid(s: &str) -> bool {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$").expect("uuid re")
    })
    .is_match(s)
}

/// A `z.uuid()` field (the Zod program checks it is a string; the format is checked here).
pub(super) fn uuid_at(v: &Value, k: &str) -> R<uuid::Uuid> {
    match v.get(k).and_then(Value::as_str) {
        Some(s) if is_uuid(s) => s.parse().map_err(|_| back(format!("input: {k}"))),
        _ => Err(back(format!("input: {k} not a uuid"))),
    }
}

pub(super) fn opt_uuid_at(v: &Value, k: &str) -> R<Option<uuid::Uuid>> {
    match v.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => uuid_at(v, k).map(Some),
    }
}

pub(super) fn uuids_at(v: &Value, k: &str) -> R<Vec<uuid::Uuid>> {
    let a = v.get(k).and_then(Value::as_array).ok_or_else(|| back(format!("input: {k}")))?;
    a.iter()
        .map(|x| match x.as_str() {
            Some(s) if is_uuid(s) => s.parse().map_err(|_| back("input: uuid")),
            _ => Err(back(format!("input: {k} not uuids"))),
        })
        .collect()
}

pub(super) fn s_at<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str)
}

/// JS `x || null` on an optional string.
pub(super) fn or_null(v: &Value, k: &str) -> Option<String> {
    s_at(v, k).filter(|s| !s.is_empty()).map(String::from)
}

pub(super) fn bad_request(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

pub(super) fn ok_true() -> V {
    V::obj().set("ok", true).build()
}

pub(super) fn to_json(v: &V) -> Value {
    encode(v, &mut Vec::new(), &mut Vec::new())
}

pub(super) fn now() -> chrono::DateTime<chrono::Utc> {
    super::edits::now_ms()
}

/// `s.normalize('NFKD').replace(/\p{M}/gu, '')`: compatibility decomposition, then every
/// combining mark dropped (`é` → `e`, full-width `Ａ` → `A`, `ﬁ` → `fi`).
pub(super) fn nfkd_no_marks(s: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    static MARK: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let mark = MARK.get_or_init(|| regex::Regex::new(r"\p{M}").expect("mark regex"));
    let d: String = s.nfkd().collect();
    mark.replace_all(&d, "").into_owned()
}

/// core `slugify`: NFKD, marks dropped, lower case, runs outside `[a-z0-9]` as one dash, dashes
/// off both ends, at most 200 characters (all ASCII by then).
pub(super) fn slugify(input: &str) -> String {
    let lower = nfkd_no_marks(input).to_lowercase();
    let mut out = String::new();
    let mut gap = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if gap && !out.is_empty() {
                out.push('-');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out.truncate(200);
    out
}

/// `firstFree`: `slug`, then `slug-2`, `slug-3`…
fn first_free(slug: &str, taken: &[String]) -> String {
    if !taken.iter().any(|t| t == slug) {
        return slug.to_string();
    }
    let mut n = 2;
    loop {
        let c = format!("{slug}-{n}");
        if !taken.iter().any(|t| *t == c) {
            return c;
        }
        n += 1;
    }
}

async fn unique_blog_handle(ctx: &Ctx<'_>, base: &str, except: Option<uuid::Uuid>) -> R<String> {
    let slug = slugify(base);
    let slug = if slug.is_empty() { "blog".to_string() } else { slug };
    let like = format!("{slug}-%");
    let rows = query_c(ctx, r#"select "id", "handle" from "blog" where ("blog"."handle" = $1 or "blog"."handle" ilike $2)"#, &[&slug, &like]).await?;
    let taken: Vec<String> = rows.iter().filter(|r| Some(r.get::<_, uuid::Uuid>(0)) != except).map(|r| r.get(1)).collect();
    Ok(first_free(&slug, &taken))
}

async fn unique_article_handle(ctx: &Ctx<'_>, blog_id: uuid::Uuid, base: &str, except: Option<uuid::Uuid>) -> R<String> {
    let slug = slugify(base);
    let slug = if slug.is_empty() { "post".to_string() } else { slug };
    let like = format!("{slug}-%");
    let rows = query_c(
        ctx,
        r#"select "id", "handle" from "article" where ("article"."blog_id" = $1 and ("article"."handle" = $2 or "article"."handle" ilike $3))"#,
        &[&blog_id, &slug, &like],
    )
    .await?;
    let taken: Vec<String> = rows.iter().filter(|r| Some(r.get::<_, uuid::Uuid>(0)) != except).map(|r| r.get(1)).collect();
    Ok(first_free(&slug, &taken))
}

// ---------------------------------------------------------------- blog

/// `blog.createBlog`: a blog with a free handle; `{ id }`.
pub async fn blog_create_blog(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_blog_create_blog"), &i)?;
    let title = s_at(&w, "title").unwrap_or_default().to_string();
    let base = s_at(&w, "handle").unwrap_or(&title).to_string();
    let handle = unique_blog_handle(ctx, &base, None).await?;
    let policy = s_at(&w, "commentPolicy").unwrap_or("disabled").to_string();
    let row = super::query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "blog" ("id", "store_id", "handle", "title", "comment_policy", "template_suffix", "seo_title", "seo_description") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7) returning "id""#
        ),
        &[&ctx.scope.member.store_id, &handle, &title, &policy, &or_null(&w, "templateSuffix"), &or_null(&w, "seoTitle"), &or_null(&w, "seoDescription")],
    )
    .await?;
    let id: uuid::Uuid = row.get(0);
    let out = V::obj().set("id", id.to_string()).build();
    record_change(ctx, "blog.createBlog", &i, &out).await;
    Ok(out)
}

/// `blog.updateBlog`: title, handle (kept free), comment policy, template, SEO; `{ ok: true }`.
pub async fn blog_update_blog(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_blog_update_blog"), &i)?;
    let id = uuid_at(&input, "id")?;
    let w = input.get("write").cloned().unwrap_or(Value::Null);
    let handle = match s_at(&w, "handle").filter(|h| !h.is_empty()) {
        Some(h) => Some(unique_blog_handle(ctx, h, Some(id)).await?),
        None => None,
    };
    let mut sets: Vec<(&str, Param)> = vec![("title", Box::new(s_at(&w, "title").unwrap_or_default().to_string()))];
    if let Some(h) = handle {
        sets.push(("handle", Box::new(h)));
    }
    if let Some(p) = s_at(&w, "commentPolicy").filter(|p| !p.is_empty()) {
        sets.push(("comment_policy", Box::new(p.to_string())));
    }
    if w.get("templateSuffix").is_some() {
        sets.push(("template_suffix", Box::new(or_null(&w, "templateSuffix"))));
    }
    sets.push(("seo_title", Box::new(or_null(&w, "seoTitle"))));
    sets.push(("seo_description", Box::new(or_null(&w, "seoDescription"))));
    sets.push(("updated_at", Box::new(now())));
    update_where(ctx, "blog", sets, id).await?;
    let out = ok_true();
    record_change(ctx, "blog.updateBlog", &i, &out).await;
    Ok(out)
}

/// `update "t" set … where "t"."id" = $n` (no returning).
async fn update_where(ctx: &Ctx<'_>, table: &str, sets: Vec<(&str, Param)>, id: uuid::Uuid) -> R<u64> {
    let cols: Vec<String> = sets.iter().enumerate().map(|(n, (c, _))| format!(r#""{c}" = ${}"#, n + 1)).collect();
    // rust-api-ok: column names are fixed literals of this file
    let sql = format!(r#"update "{table}" set {} where "{table}"."id" = ${}"#, cols.join(", "), sets.len() + 1);
    let mut params: Vec<&(dyn ToSql + Sync)> = sets.iter().map(|(_, p)| p.as_ref() as &(dyn ToSql + Sync)).collect();
    params.push(&id);
    exec_c(ctx, &sql, &params).await
}

/// core `normaliseTags`: trimmed, inner whitespace one space, case-insensitive duplicates dropped.
fn normalise_tags(tags: &[Value]) -> Vec<String> {
    let js_space = |c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}';
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for t in tags.iter().filter_map(Value::as_str) {
        let mut tag = String::new();
        let mut gap = false;
        for c in t.trim_matches(js_space).chars() {
            if js_space(c) {
                gap = true;
            } else {
                if gap {
                    tag.push(' ');
                }
                gap = false;
                tag.push(c);
            }
        }
        let key = tag.to_lowercase();
        if tag.is_empty() || seen.contains(&key) {
            continue;
        }
        seen.push(key);
        out.push(tag);
    }
    out
}

/// `articleRow` + `resolvePublication`: the columns a post write sets (status and date included).
fn article_sets(w: &Value, at: chrono::DateTime<chrono::Utc>) -> R<Vec<(&'static str, Param)>> {
    if w.get("publishedAt").is_some_and(|v| !v.is_null()) {
        return Err(back("publishedAt: a date (z.coerce.date, TS's)"));
    }
    let status = s_at(w, "status").unwrap_or("draft");
    let (status, published): (&str, Option<chrono::DateTime<chrono::Utc>>) = match status {
        "draft" => ("draft", None),
        "scheduled" => return Err(bad_request("Pick a date and time to schedule the post")),
        _ => ("published", Some(at)),
    };
    let body: Option<Value> = match w.get("body") {
        None | Some(Value::Null) => None,
        Some(b) => Some(b.clone()),
    };
    let tags = normalise_tags(w.get("tags").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]));
    let mut sets: Vec<(&'static str, Param)> = vec![
        ("blog_id", Box::new(uuid_at(w, "blogId")?)),
        ("title", Box::new(s_at(w, "title").unwrap_or_default().to_string())),
        ("author", Box::new(s_at(w, "author").map(|a| super::input::js_trim(a).to_string()).unwrap_or_default())),
        ("body", Box::new(body)),
        ("excerpt", Box::new(s_at(w, "excerpt").map(|e| super::input::js_trim(e).to_string()).filter(|e| !e.is_empty()))),
        ("image_media_id", Box::new(opt_uuid_at(w, "imageMediaId")?)),
        ("image_alt", Box::new(s_at(w, "imageAlt").map(|e| super::input::js_trim(e).to_string()).filter(|e| !e.is_empty()))),
        ("tags", Box::new(tags)),
    ];
    if w.get("templateSuffix").is_some() {
        sets.push(("template_suffix", Box::new(or_null(w, "templateSuffix"))));
    }
    sets.push(("seo_title", Box::new(or_null(w, "seoTitle"))));
    sets.push(("seo_description", Box::new(or_null(w, "seoDescription"))));
    sets.push(("status", Box::new(status.to_string())));
    sets.push(("published_at", Box::new(published)));
    Ok(sets)
}

/// `assertBlog`, and a picture that exists (else TS fails on the foreign key: hand back).
async fn check_post_refs(ctx: &Ctx<'_>, w: &Value) -> R<()> {
    let blog_id = uuid_at(w, "blogId")?;
    if query_opt_c(ctx, r#"select "id" from "blog" where "blog"."id" = $1"#, &[&blog_id]).await?.is_none() {
        return Err(bad_request("Choose a blog for this post"));
    }
    if let Some(m) = opt_uuid_at(w, "imageMediaId")? {
        if query_opt_c(ctx, r#"select "id" from "media" where "media"."id" = $1"#, &[&m]).await?.is_none() {
            return Err(back("imageMediaId: no such media (TS fails on the foreign key)"));
        }
    }
    Ok(())
}

/// `blog.create`: a post with a free handle in its blog; `{ id }`.
pub async fn blog_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_blog_create"), &i)?;
    if w.get("publishedAt").is_some_and(|v| !v.is_null()) {
        return Err(back("publishedAt: a date (z.coerce.date, TS's)"));
    }
    check_post_refs(ctx, &w).await?;
    let blog_id = uuid_at(&w, "blogId")?;
    let title = s_at(&w, "title").unwrap_or_default().to_string();
    let base = s_at(&w, "handle").unwrap_or(&title).to_string();
    let handle = unique_article_handle(ctx, blog_id, &base, None).await?;
    let mut sets = article_sets(&w, now())?;
    sets.insert(0, ("handle", Box::new(handle)));
    let cols: Vec<String> = sets.iter().map(|(c, _)| format!(r#""{c}""#)).collect();
    let marks: Vec<String> = (0..sets.len()).map(|n| format!("${}", n + 2)).collect();
    let sql = format!(
        // rust-api-ok: column names are fixed literals of this file
        r#"insert into "article" ("id", "store_id", {}) values ({NEW_ID_SQL}, $1, {}) returning "id""#,
        cols.join(", "),
        marks.join(", ")
    );
    let mut params: Vec<&(dyn ToSql + Sync)> = vec![&ctx.scope.member.store_id];
    params.extend(sets.iter().map(|(_, p)| p.as_ref() as &(dyn ToSql + Sync)));
    let row = super::query_one_c(ctx, &sql, &params).await?;
    let id: uuid::Uuid = row.get(0);
    let out = V::obj().set("id", id.to_string()).build();
    record_change(ctx, "blog.create", &i, &out).await;
    Ok(out)
}

/// `blog.update`: the whole post written again; the handle re-checked when it or the blog changes.
pub async fn blog_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_blog_update"), &i)?;
    let id = uuid_at(&input, "id")?;
    let w = input.get("write").cloned().unwrap_or(Value::Null);
    if w.get("publishedAt").is_some_and(|v| !v.is_null()) {
        return Err(back("publishedAt: a date (z.coerce.date, TS's)"));
    }
    check_post_refs(ctx, &w).await?;
    let Some(cur) = query_opt_c(ctx, r#"select "handle", "blog_id" from "article" where "article"."id" = $1"#, &[&id]).await? else {
        return Err(bad_request("This post no longer exists"));
    };
    let cur_handle: String = cur.get(0);
    let cur_blog: uuid::Uuid = cur.get(1);
    let blog_id = uuid_at(&w, "blogId")?;
    let given = s_at(&w, "handle").filter(|h| !h.is_empty());
    let handle = if given.is_some() || cur_blog != blog_id {
        unique_article_handle(ctx, blog_id, given.unwrap_or(&cur_handle), Some(id)).await?
    } else {
        cur_handle
    };
    let at = now();
    let mut sets = article_sets(&w, at)?;
    sets.push(("handle", Box::new(handle)));
    sets.push(("updated_at", Box::new(at)));
    update_where(ctx, "article", sets, id).await?;
    let out = ok_true();
    record_change(ctx, "blog.update", &i, &out).await;
    Ok(out)
}

/// `blog.publish` / `blog.unpublish` (`setArticlesPublished`).
pub async fn blog_set_published(ctx: &Ctx<'_>, i: In, published: bool) -> R<V> {
    let input = parse_in(zprog!("in_blog_ids"), &i)?;
    let ids = uuids_at(&input, "ids")?;
    let at = now();
    if published {
        exec_c(
            ctx,
            r#"update "article" set "status" = 'published', "published_at" = least(coalesce("article"."published_at", $1), $1), "updated_at" = $1 where "article"."id" = any($2)"#,
            &[&at, &ids],
        )
        .await?;
    } else {
        exec_c(ctx, r#"update "article" set "status" = 'draft', "published_at" = null, "updated_at" = $1 where "article"."id" = any($2)"#, &[&at, &ids]).await?;
    }
    let out = ok_true();
    record_change(ctx, if published { "blog.publish" } else { "blog.unpublish" }, &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- pages

const EMPTY_LAYOUT: &str = r#"{"root":{"props":{}},"content":[],"zones":{}}"#;

/// `pages.create`: the page row back. A taken handle (TS: unique-index 500) hands back.
pub async fn pages_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_pages_create"), &i)?;
    let handle = s_at(&w, "handle").unwrap_or_default().to_string();
    if query_opt_c(ctx, r#"select "id" from "page" where "page"."handle" = $1"#, &[&handle]).await?.is_some() {
        return Err(back("handle taken (TS fails on the unique index)"));
    }
    let layout: Value = serde_json::from_str(EMPTY_LAYOUT).expect("layout");
    let cols = returning_list(ctx, "page").await?;
    let row = super::query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL and the returning list are fixed fragments
        &format!(r#"insert into "page" ("id", "store_id", "handle", "title", "template_suffix", "data") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5) returning {cols}"#),
        &[&ctx.scope.member.store_id, &handle, &s_at(&w, "title").unwrap_or_default(), &or_null(&w, "templateSuffix"), &layout],
    )
    .await?;
    let out = row_v(&row);
    record_change(ctx, "pages.create", &i, &out).await;
    Ok(out)
}

/// `pages.update` (`updatePage`): details, visibility, template; a new handle leaves a redirect
/// and moves menu links (`onHandleChange`, kind page). The row back, or null.
pub async fn pages_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_pages_update"), &i)?;
    let id = uuid_at(&w, "id")?;
    let Some(cur) = query_opt_c(ctx, r#"select "published_at", "handle" from "page" where "page"."id" = $1"#, &[&id]).await? else {
        let out = V::Null;
        record_change(ctx, "pages.update", &i, &out).await;
        return Ok(out);
    };
    let cur_published: Option<chrono::DateTime<chrono::Utc>> = cur.get(0);
    let cur_handle: String = cur.get(1);
    let new_handle = s_at(&w, "handle").map(String::from).unwrap_or_else(|| cur_handle.clone());
    if new_handle != cur_handle
        && query_opt_c(ctx, r#"select "id" from "page" where "page"."handle" = $1 and "page"."id" <> $2"#, &[&new_handle, &id]).await?.is_some()
    {
        return Err(back("handle taken (TS fails on the unique index)"));
    }
    let plan = super::handle_change::plan_kind(ctx, "page", "/pages/", &cur_handle, &new_handle).await?;
    let at = now();
    let mut sets: Vec<(&str, Param)> = Vec::new();
    for (k, col) in [("title", "title"), ("handle", "handle"), ("seoTitle", "seo_title"), ("seoDescription", "seo_description")] {
        if let Some(v) = w.get(k) {
            sets.push((col, Box::new(v.as_str().map(String::from))));
        }
    }
    if let Some(b) = w.get("body") {
        sets.push(("body", Box::new(if b.is_null() { None } else { Some(b.clone()) })));
    }
    sets.push(("updated_at", Box::new(at)));
    if w.get("templateSuffix").is_some() {
        sets.push(("template_suffix", Box::new(or_null(&w, "templateSuffix"))));
    }
    if let Some(vis) = w.get("visible").and_then(Value::as_bool) {
        sets.push(("published_at", Box::new(if vis { Some(cur_published.unwrap_or(at)) } else { None })));
    }
    let cols = returning_list(ctx, "page").await?;
    let names: Vec<String> = sets.iter().enumerate().map(|(n, (c, _))| format!(r#""{c}" = ${}"#, n + 1)).collect();
    // rust-api-ok: column names are fixed literals of this file
    let sql = format!(r#"update "page" set {} where "page"."id" = ${} returning {cols}"#, names.join(", "), sets.len() + 1);
    let mut params: Vec<&(dyn ToSql + Sync)> = sets.iter().map(|(_, p)| p.as_ref() as &(dyn ToSql + Sync)).collect();
    params.push(&id);
    let row = query_opt_c(ctx, &sql, &params).await?;
    let out = match row {
        Some(r) => {
            if let Some(p) = &plan {
                super::handle_change::apply(ctx, p).await?;
            }
            row_v(&r)
        }
        None => V::Null,
    };
    record_change(ctx, "pages.update", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- redirects

pub(super) fn js_space_ascii(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\u{b}' | '\u{c}' | '\r')
}

pub(super) fn is_http(s: &str) -> bool {
    let l = s.to_ascii_lowercase();
    l.starts_with("http://") || l.starts_with("https://")
}

/// `normaliseRedirectPath` for plain ASCII paths without escapes or absolute URLs; None hands
/// back (TS's `new URL` / `decodeURI` rules).
pub(super) fn norm_path(input: &str) -> Option<String> {
    if !input.is_ascii() {
        return None;
    }
    let v = input.trim_matches(js_space_ascii);
    if is_http(v) {
        return None;
    }
    let v = v.split(['?', '#']).next().unwrap_or("");
    if v.contains('%') {
        return None;
    }
    let mut s = if v.starts_with('/') { v.to_string() } else { format!("/{v}") };
    while s.contains("//") {
        s = s.replace("//", "/");
    }
    if s.len() > 1 {
        s = s.trim_end_matches('/').to_string();
    }
    Some(s.to_ascii_lowercase())
}

pub(super) fn path_error(p: &str) -> Option<&'static str> {
    if p.is_empty() || p == "/" {
        return Some("Enter the old path, for example /products/old-name");
    }
    if p.len() > 500 {
        return Some("Path is too long");
    }
    if p.chars().any(js_space_ascii) {
        return Some("Paths cannot contain spaces");
    }
    if p.starts_with("/-") || p.starts_with("/_next") || p.starts_with("/api/") {
        return Some("That path is reserved");
    }
    None
}

/// `redirects.save`: create or edit one redirect (`RedirectWriteSchema` + `saveRedirect`).
pub async fn redirects_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_redirects_save"), &i)?;
    let id = opt_uuid_at(&input, "id")?;
    let raw_path = s_at(&input, "path").unwrap_or_default();
    let raw_target = s_at(&input, "target").unwrap_or_default();
    if !raw_path.is_ascii() || !raw_target.is_ascii() {
        return Err(back("redirect: non-ASCII text (TS's URL rules)"));
    }
    let (tp, tt) = (raw_path.trim_matches(js_space_ascii), raw_target.trim_matches(js_space_ascii));
    if tp.is_empty() || tp.len() > 500 || tt.is_empty() || tt.len() > 2000 {
        return Err(back("redirect: Zod length message (TS answers)"));
    }
    if is_http(tt) {
        return Err(back("redirect: absolute URL target (new URL, TS's)"));
    }
    let path = norm_path(tp).ok_or_else(|| back("redirect: path needs TS's URL rules"))?;
    let target = if tt.starts_with('/') { tt.to_string() } else { format!("/{tt}") };
    let mut issues: Vec<&str> = Vec::new();
    if let Some(e) = path_error(&path) {
        issues.push(e);
    }
    let target_error = if target.len() > 2000 {
        Some("Target is too long")
    } else if target.chars().any(js_space_ascii) {
        Some("Paths cannot contain spaces")
    } else {
        None
    };
    if let Some(e) = target_error {
        issues.push(e);
    }
    if target_error.is_none() {
        let back_to = norm_path(&target).ok_or_else(|| back("redirect: target needs TS's URL rules"))?;
        if back_to == path {
            issues.push("A path cannot redirect to itself");
        }
    }
    if !issues.is_empty() {
        return Err(bad_request(issues.join(". ")));
    }
    let clash = match id {
        Some(id) => query_opt_c(ctx, r#"select "id" from "url_redirect" where ("url_redirect"."path" = $1 and "url_redirect"."id" <> $2)"#, &[&path, &id]).await?,
        None => query_opt_c(ctx, r#"select "id" from "url_redirect" where "url_redirect"."path" = $1"#, &[&path]).await?,
    };
    if clash.is_some() {
        return Err(Out::Err(RpcError::new("CONFLICT", 409, format!("A redirect from {path} already exists"))));
    }
    // `leadsBack`: up to 10 hops from the target along stored redirects.
    let mut at = target.clone();
    let mut hop = 0;
    while hop < 10 && at.starts_with('/') {
        let from = norm_path(&at).ok_or_else(|| back("redirect: a stored target needs TS's URL rules"))?;
        if from == path {
            return Err(Out::Err(RpcError::new(
                "CONFLICT",
                409,
                format!("{target} already redirects back to {path}, so shoppers would go round in a loop"),
            )));
        }
        let next = match id {
            Some(id) => query_opt_c(ctx, r#"select "target" from "url_redirect" where ("url_redirect"."path" = $1 and "url_redirect"."id" <> $2)"#, &[&from, &id]).await?,
            None => query_opt_c(ctx, r#"select "target" from "url_redirect" where "url_redirect"."path" = $1"#, &[&from]).await?,
        };
        match next {
            Some(r) => at = r.get(0),
            None => break,
        }
        hop += 1;
    }
    let cols = returning_list(ctx, "url_redirect").await?;
    let row = match id {
        Some(id) => {
            // rust-api-ok: the returning list is a fixed fragment
            let q = format!(r#"update "url_redirect" set "path" = $1, "target" = $2, "updated_at" = $3 where "url_redirect"."id" = $4 returning {cols}"#);
            match query_opt_c(ctx, &q, &[&path, &target, &now(), &id]).await? {
                Some(r) => r,
                None => return Err(back("redirect not found (TS throws a CommerceError)")),
            }
        }
        None => {
            // rust-api-ok: NEW_ID_SQL and the returning list are fixed fragments
            let q = format!(r#"insert into "url_redirect" ("id", "store_id", "path", "target", "source") values ({NEW_ID_SQL}, $1, $2, $3, 'manual') returning {cols}"#);
            super::query_one_c(ctx, &q, &[&ctx.scope.member.store_id, &path, &target]).await?
        }
    };
    let out = row_v(&row);
    record_change(ctx, "redirects.save", &i, &out).await;
    Ok(out)
}

/// `redirects.dismissBrokenLinks`: how many were hidden.
pub async fn redirects_dismiss(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_redirects_dismiss"), &i)?;
    let ids = uuids_at(&input, "ids")?;
    let n = query_c(ctx, r#"update "broken_link" set "dismissed_at" = now() where "broken_link"."id" = any($1) returning "id""#, &[&ids]).await?.len();
    let out = V::I(n as i64);
    record_change(ctx, "redirects.dismissBrokenLinks", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- menus, policies, messages

/// `navigation.updateSettings`: header and footer menus by handle; the parsed settings back.
pub async fn navigation_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let s = parse_in(zprog!("in_navigation_settings"), &i)?;
    let row = query_opt_c(ctx, r#"update "store" set "navigation" = $1 where "store"."id" = $2 returning "navigation""#, &[&s, &ctx.scope.member.store_id]).await?;
    let saved: Option<Value> = row.and_then(|r| r.get(0));
    let parsed = match saved.as_ref().map(|v| safe_parse(zprog!("in_navigation_settings"), v)) {
        Some(Ok(Some(v))) => v,
        Some(Err(w)) => return Err(back(w)),
        _ => json!({ "main": null, "footer": [] }),
    };
    let out = V::J(parsed);
    record_change(ctx, "navigation.updateSettings", &i, &out).await;
    Ok(out)
}

/// `policies.saveSettings`: legal name and grievance officer into `preferences.policies`.
pub async fn policies_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let s = parse_in(zprog!("in_policies_settings"), &i)?;
    let policies = match safe_parse(zprog!("policy_settings"), &s) {
        Ok(Some(v)) => v,
        Ok(None) => return Err(back("policy settings: second parse fails (TS throws)")),
        Err(w) => return Err(back(w)),
    };
    let blob = json!({ "policies": policies });
    exec_c(ctx, r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || $1::jsonb where "store"."id" = $2"#, &[&blob, &ctx.scope.member.store_id]).await?;
    let out = V::J(policies);
    record_change(ctx, "policies.saveSettings", &i, &out).await;
    Ok(out)
}

const POLICY_TITLES: &[(&str, &str)] = &[
    ("refund-policy", "Refund and returns policy"),
    ("privacy-policy", "Privacy policy"),
    ("terms-of-service", "Terms of service"),
    ("shipping-policy", "Shipping policy"),
    ("contact-information", "Contact information"),
];

/// `policies.save` (`savePolicy`): the policy page upserted by handle; a live policy may not
/// still hold a template gap.
pub async fn policies_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_policies_save"), &i)?;
    let kind = s_at(&w, "type").unwrap_or_default().to_string();
    let Some((_, default_title)) = POLICY_TITLES.iter().find(|(k, _)| *k == kind) else {
        return Err(back("unknown policy type"));
    };
    let published = w.get("published").and_then(Value::as_bool).unwrap_or(false);
    let body = w.get("body").cloned().unwrap_or(Value::Null);
    let text = if body.is_null() { "\"\"".to_string() } else { serde_json::to_string(&body).map_err(|_| back("body"))? };
    if published {
        let left: Vec<&str> = konst!("policy_placeholders").as_array().into_iter().flatten().filter_map(Value::as_str).filter(|p| text.contains(p)).collect();
        if !left.is_empty() {
            return Err(bad_request(format!("Fill in {} before showing this policy on your store, or keep it hidden.", left.join(", "))));
        }
    }
    let title = s_at(&w, "title").map(|t| super::input::js_trim(t).to_string()).filter(|t| !t.is_empty()).unwrap_or_else(|| default_title.to_string());
    let at = now();
    let layout: Value = serde_json::from_str(EMPTY_LAYOUT).expect("layout");
    let body_p: Option<Value> = if body.is_null() { None } else { Some(body) };
    let published_at = published.then_some(at);
    let row = super::query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "page" ("id", "store_id", "handle", "title", "body", "data", "published_at", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7)
               on conflict ("store_id", "handle") do update set "title" = $3, "body" = $4, "updated_at" = $7,
               "published_at" = case when $8 then coalesce("page"."published_at", $7) else null end
               returning "title", "id", "published_at", "body", "updated_at""#
        ),
        &[&ctx.scope.member.store_id, &kind, &title, &body_p, &layout, &published_at, &at, &published],
    )
    .await?;
    let pub_at: Option<chrono::DateTime<chrono::Utc>> = row.get(2);
    let body_out: Option<Value> = row.get(3);
    let upd: chrono::DateTime<chrono::Utc> = row.get(4);
    let out = V::obj()
        .set("type", kind)
        .set("title", row.get::<_, String>(0))
        .set("pageId", row.get::<_, uuid::Uuid>(1).to_string())
        .set("published", pub_at.is_some())
        .set("body", body_out.map(V::J).unwrap_or(V::Null))
        .set("updatedAt", V::Date(upd))
        .build();
    record_change(ctx, "policies.save", &i, &out).await;
    Ok(out)
}

/// `notifications.setMessage` (`setMessageOn`): one automatic message on or off; `{ id, on }`.
pub async fn notifications_set_message(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_notifications_set_message"), &i)?;
    let id = s_at(&w, "id").unwrap_or_default().to_string();
    let on = w.get("on").and_then(Value::as_bool).unwrap_or(false);
    let row = query_opt_c(ctx, r#"select "notifications" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<Value> = row.and_then(|r| r.get(0));
    let mut blob: Map<String, Value> = match &raw {
        None | Some(Value::Null) => Map::new(),
        Some(Value::Object(o)) => o.clone(),
        Some(_) => return Err(back("notifications blob is not an object")),
    };
    let settings = super::zparse::parse_or(zprog!("notification_settings"), raw.as_ref().unwrap_or(&Value::Null), &json!({})).map_err(back)?;
    let off: Vec<String> = settings.get("off").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(String::from).collect();
    let switchable = konst!("switchable_messages").as_array().is_some_and(|a| a.iter().any(|x| x.as_str() == Some(&id)));
    let next: Vec<String> = if !switchable {
        off
    } else {
        let mut rest: Vec<String> = off.into_iter().filter(|x| *x != id).collect();
        if !on {
            rest.push(id.clone());
        }
        rest
    };
    let is_on = !(switchable && next.contains(&id));
    blob.insert("off".into(), json!(next));
    exec_c(ctx, r#"update "store" set "notifications" = $1 where "store"."id" = $2"#, &[&Value::Object(blob), &ctx.scope.member.store_id]).await?;
    let out = V::obj().set("id", id).set("on", is_on).build();
    record_change(ctx, "notifications.setMessage", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- pre-order settings

async fn preorder_now(ctx: &Ctx<'_>) -> R<V> {
    let row = query_opt_c(ctx, r#"select "preorder" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<Value> = row.and_then(|r| r.get(0));
    Ok(super::store_prefs::preorder(raw.as_ref()).unwrap_or_else(|_| super::store_prefs::preorder(None).expect("defaults")))
}

async fn save_preorder(ctx: &Ctx<'_>, next: &Value) -> R<V> {
    let row = query_opt_c(ctx, r#"update "store" set "preorder" = $1 where "store"."id" = $2 returning "preorder""#, &[next, &ctx.scope.member.store_id]).await?;
    let saved: Option<Value> = row.and_then(|r| r.get(0));
    Ok(super::store_prefs::preorder(saved.as_ref()).unwrap_or_else(|_| super::store_prefs::preorder(None).expect("defaults")))
}

/// `store.updatePreorderNote`: only the note; the rules kept.
pub async fn store_preorder_note(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_store_preorder_note"), &i)?;
    let mut cur = to_json(&preorder_now(ctx).await?);
    let note = s_at(&w, "note").filter(|n| !n.is_empty()).map(|n| Value::String(n.into())).unwrap_or(Value::Null);
    if let Some(o) = cur.as_object_mut() {
        o.insert("note".into(), note);
    }
    let out = save_preorder(ctx, &cur).await?;
    record_change(ctx, "store.updatePreorderNote", &i, &out).await;
    Ok(out)
}

/// `store.updatePreorder`: the rules (input read by the same schema as the saved setting); the
/// note kept.
pub async fn store_preorder(ctx: &Ctx<'_>, i: In) -> R<V> {
    if !i.raw().is_object() {
        return Err(back("input: not an object"));
    }
    let parsed = super::store_prefs::preorder(Some(i.raw())).map_err(|_| back("input: zod refuses (TS answers)"))?;
    let mut next = to_json(&parsed);
    let cur = to_json(&preorder_now(ctx).await?);
    if let Some(o) = next.as_object_mut() {
        o.insert("note".into(), cur.get("note").cloned().unwrap_or(Value::Null));
    }
    let out = save_preorder(ctx, &next).await?;
    record_change(ctx, "store.updatePreorder", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- admin accent

/// `normaliseAccent`: `#rrggbb` from 3 or 6 hex digits (with or without `#`).
fn accent(v: Option<&str>) -> Option<String> {
    let t = super::input::js_trim(v?);
    let d = t.strip_prefix('#').unwrap_or(t);
    if !(d.len() == 3 || d.len() == 6) || !d.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let d = d.to_ascii_lowercase();
    Some(if d.len() == 3 { format!("#{}", d.chars().flat_map(|c| [c, c]).collect::<String>()) } else { format!("#{d}") })
}

/// `AccentInput`: `{ accent: string(max 16) | null }` with a valid colour.
fn accent_input(i: &In) -> R<Option<String>> {
    match i.raw().get("accent") {
        Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.encode_utf16().count() <= 16 => accent(Some(s)).map(Some).ok_or_else(|| back("input: not a colour (TS answers)")),
        _ => Err(back("input: accent")),
    }
}

/// `present`: the member's and the store's accent, which one shows, and who may change the default.
async fn present_accent(ctx: &Ctx<'_>) -> R<V> {
    let m = &ctx.scope.member;
    let s = query_opt_c(ctx, r#"select "admin_accent" from "store" where "store"."id" = $1"#, &[&m.store_id]).await?;
    let mine = query_opt_c(ctx, r#"select "admin_accent" from "store_member" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#, &[&m.store_id, &m.user_id]).await?;
    let store_default = accent(s.as_ref().and_then(|r| r.get::<_, Option<String>>(0)).as_deref());
    let mine = accent(mine.as_ref().and_then(|r| r.get::<_, Option<String>>(0)).as_deref());
    let effective = mine.clone().or_else(|| store_default.clone());
    Ok(V::obj()
        .set("mine", mine.map(V::S).unwrap_or(V::Null))
        .set("storeDefault", store_default.map(V::S).unwrap_or(V::Null))
        .set("effective", effective.map(V::S).unwrap_or(V::Null))
        .set("storeId", m.store_id.to_string())
        .set("organizationId", m.organization_id.clone())
        .set("canSetStoreDefault", ctx.scope.is_owner)
        .build())
}

/// `appearance.setMine`: this member's own accent.
pub async fn appearance_set_mine(ctx: &Ctx<'_>, i: In) -> R<V> {
    let a = accent_input(&i)?;
    let m = &ctx.scope.member;
    exec_c(
        ctx,
        r#"update "store_member" set "admin_accent" = $1, "updated_at" = $2 where ("store_member"."store_id" = $3 and "store_member"."user_id" = $4)"#,
        &[&a, &now(), &m.store_id, &m.user_id],
    )
    .await?;
    let out = present_accent(ctx).await?;
    record_change(ctx, "appearance.setMine", &i, &out).await;
    Ok(out)
}

/// `appearance.setStoreDefault`: the store's accent; the owner only.
pub async fn appearance_set_store_default(ctx: &Ctx<'_>, i: In) -> R<V> {
    let a = accent_input(&i)?;
    if !ctx.scope.is_owner {
        return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "Only the store owner can set the default")));
    }
    exec_c(ctx, r#"update "store" set "admin_accent" = $1 where "store"."id" = $2"#, &[&a, &ctx.scope.member.store_id]).await?;
    let out = present_accent(ctx).await?;
    record_change(ctx, "appearance.setStoreDefault", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_and_paths() {
        assert_eq!(slugify("  Hello, World! "), "hello-world");
        assert_eq!(slugify("--a--b--"), "a-b");
        assert_eq!(slugify("Café Crème"), "cafe-creme");
        assert_eq!(slugify("Ｇｌａｓｓ　Ｐａｄ"), "glass-pad");
        assert_eq!(slugify("Talongames 幻 Maboroshi"), "talongames-maboroshi");
        assert_eq!(slugify("🔥 Hot ﬁnds 🔥"), "hot-finds");
        assert_eq!(slugify("İstanbul Ⅻ"), "istanbul-xii");
        assert_eq!(slugify("é"), "e");
        assert_eq!(slugify("幻"), "");
        let f = |n: &str| super::super::kit_writes_content9::safe_filename(n).ok();
        assert_eq!(f("Café Crème.JPG").as_deref(), Some("cafe-creme"));
        assert_eq!(f("Ｐｈｏｔｏ　１.png").as_deref(), Some("photo-1"));
        assert_eq!(f("🔥_hot__pic .jpeg").as_deref(), Some("-hot-pic"));
        assert_eq!(f("幻.png").as_deref(), Some("file"));
        assert_eq!(first_free("news", &["news".into(), "news-2".into()]), "news-3");
        assert_eq!(norm_path("Products//Old-Tee/?x=1").as_deref(), Some("/products/old-tee"));
        assert_eq!(norm_path("/a%20b"), None);
        assert_eq!(accent(Some(" #ABC ")).as_deref(), Some("#aabbcc"));
        assert_eq!(accent(Some("12345")), None);
        assert_eq!(normalise_tags(&[json!(" a  b "), json!("A B"), json!(""), json!("c")]), vec!["a b", "c"]);
    }
}
