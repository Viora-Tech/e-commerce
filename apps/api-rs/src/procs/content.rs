//! Online Store › Blog posts reads (core blog/service.ts), written with the porting kit.
use super::input::{str_item, uuid_item};
use super::kit::{self, id};
use super::order_where::Sql;
use super::{db_err, In, Out, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Utc};

/// `blog.blogs` (`listBlogs`). TS first creates "News" when the store has no blog: that write
/// stays on TS (hand back).
pub async fn blogs(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: a count, one row
    if kit::int(ctx, r#"select count(*)::int from "blog""#, &[]).await? == 0 {
        return Err(Out::Fallback("no blog yet: TS creates News".into()));
    }
    kit::list(
        ctx,
        r#"select "id" as "id", "title" as "title", "handle" as "handle", "comment_policy" as "commentPolicy", "template_suffix" as "templateSuffix", "seo_title" as "seoTitle", "seo_description" as "seoDescription", "updated_at" as "updatedAt", (select count(*)::int from "article" a where a.blog_id = "blog"."id") as "articles" from "blog" order by "blog"."created_at" asc"#,
        &[],
    )
    .await
}

const VISIBLE: &str = r#"("article"."status" <> 'draft' and "article"."published_at" is not null and "article"."published_at" <= $1)"#;

/// `blog.counts` (`articleCounts`).
pub async fn counts(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let now = Utc::now();
    kit::one(
        ctx,
        r#"select count(*)::int as "all", count(*) filter (where ("article"."status" <> 'draft' and "article"."published_at" is not null and "article"."published_at" <= $1))::int as "published", count(*) filter (where "article"."status" = 'scheduled' and "article"."published_at" > $1)::int as "scheduled", count(*) filter (where "article"."status" = 'draft')::int as "draft" from "article""#,
        &[&now],
    )
    .await
}

/// `blog.defaults`: the signed-in staff member as author.
pub async fn defaults(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::obj().set("author", ctx.session.name.clone()).build())
}

/// `blog.tags` (`articleTags`).
pub async fn tags(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: every distinct tag, as articleTags reads them
    let rows = super::query_c(ctx, r#"select distinct unnest("article"."tags") as tag from "article" order by 1"#, &[]).await?;
    Ok(V::A(rows.iter().map(|r| super::cell(r, 0)).collect()))
}

/// `blog.authors` (`articleAuthors`).
pub async fn authors(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: distinct authors of one store's posts
    let rows = super::query_c(ctx, r#"select distinct "author" from "article" where "article"."author" <> '' order by "article"."author" asc"#, &[]).await?;
    Ok(V::A(rows.iter().map(|r| super::cell(r, 0)).collect()))
}

/// `blog.get` (`getArticle`).
pub async fn get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let a = id(&i.uuid("id")?)?;
    match kit::one(
        ctx,
        r#"select "article"."id" as "id", "article"."blog_id" as "blogId", "article"."title" as "title", "article"."handle" as "handle", "article"."author" as "author", "article"."body" as "body", "article"."excerpt" as "excerpt", "article"."image_media_id" as "imageMediaId", "media"."url" as "imageUrl", "article"."image_alt" as "imageAlt", "article"."tags" as "tags", "article"."status" as "status", "article"."published_at" as "publishedAt", "article"."template_suffix" as "templateSuffix", "article"."seo_title" as "seoTitle", "article"."seo_description" as "seoDescription", "blog"."handle" as "blogHandle", "article"."updated_at" as "updatedAt" from "article" inner join "blog" on "blog"."id" = "article"."blog_id" left join "media" on "media"."id" = "article"."image_media_id" where "article"."id" = $1"#,
        &[&a],
    )
    .await?
    {
        V::Null => Err(kit::not_found("This post no longer exists")),
        row => Ok(row),
    }
}

fn iso(s: Option<String>) -> R<Option<DateTime<Utc>>> {
    s.map(|x| DateTime::parse_from_rfc3339(&x).map(|d| d.with_timezone(&Utc)).map_err(|_| super::bad_input("date"))).transpose()
}

/// `blog.list` (`listArticles`).
pub async fn list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, 10_000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let query = i.opt_str("query", 0, 200)?;
    let status = i.opt_enum("status", &["all", "published", "scheduled", "draft"])?.unwrap_or_else(|| "all".into());
    let blog_id = i.opt_uuid("blogId")?;
    let tag = i.opt_str("tag", 0, 40)?;
    let blog_ids = i.opt_arr("blogIds", 0, 50, uuid_item)?;
    let tags = i.opt_arr("tags", 0, 50, str_item(0, 40))?;
    let authors = i.opt_arr("authors", 0, 50, str_item(0, 200))?;
    let from = iso(i.opt_iso("publishedFrom")?)?;
    let to = iso(i.opt_iso("publishedTo")?)?;
    let has_image = i.opt_bool("hasImage")?;
    let mut s = Sql::default();
    let mut w: Vec<String> = vec![];
    match status.as_str() {
        "published" => {
            let n = s.p(Utc::now());
            w.push(VISIBLE.replace("$1", &n));
        }
        "scheduled" => {
            let n = s.p(Utc::now());
            w.push(format!(r#"("article"."status" = 'scheduled' and "article"."published_at" > {n})"#));
        }
        "draft" => w.push(r#""article"."status" = 'draft'"#.into()),
        _ => {}
    }
    // Zod's empty string is falsy in `input.blogId ? …`: blogId is a uuid, never empty.
    if let Some(b) = blog_id {
        w.push(format!(r#""article"."blog_id" = {}"#, s.p(id(&b)?)));
    }
    if let Some(t) = tag.filter(|t| !t.is_empty()) {
        w.push(format!(r#"{} = any("article"."tags")"#, s.p(t)));
    }
    if let Some(b) = blog_ids.filter(|b| !b.is_empty()) {
        let ids: Vec<uuid::Uuid> = b.iter().map(|x| id(x)).collect::<R<_>>()?;
        w.push(format!(r#""article"."blog_id" = any({})"#, s.p(ids)));
    }
    if let Some(t) = tags.filter(|t| !t.is_empty()) {
        let ors: Vec<String> = t.into_iter().map(|x| format!(r#"{} = any("article"."tags")"#, s.p(x))).collect();
        w.push(format!("({})", ors.join(" or ")));
    }
    if let Some(a) = authors.filter(|a| !a.is_empty()) {
        w.push(format!(r#""article"."author" = any({})"#, s.p(a)));
    }
    if let Some(f) = from {
        w.push(format!(r#""article"."published_at" >= {}"#, s.p(f)));
    }
    if let Some(t) = to {
        w.push(format!(r#""article"."published_at" < {}"#, s.p(t)));
    }
    match has_image {
        Some(true) => w.push(r#""article"."image_media_id" is not null"#.into()),
        Some(false) => w.push(r#""article"."image_media_id" is null"#.into()),
        None => {}
    }
    if let Some(q) = query.filter(|q| !q.is_empty()) {
        let like = format!("%{q}%");
        w.push(format!(r#"("article"."title" ilike {} or "article"."author" ilike {})"#, s.p(like.clone()), s.p(like)));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    // rust-api-ok: fixed fragments with placeholders, like listArticles
    let total: i32 = ctx.tx.query_one(&format!(r#"select count(*)::int from "article"{wh}"#), &s.refs()).await.map_err(db_err)?.get(0);
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    // rust-api-ok: one page (limit) of the fixed list query
    let rows = ctx.tx.query(
        // rust-api-ok: fixed fragments with placeholders; page and offset as TS sends them
        &format!(r#"select "article"."id" as "id", "article"."blog_id" as "blogId", "blog"."title" as "blogTitle", "blog"."handle" as "blogHandle", "article"."title" as "title", "article"."handle" as "handle", "article"."author" as "author", "article"."excerpt" as "excerpt", "article"."status" as "status", "article"."published_at" as "publishedAt", "article"."tags" as "tags", "media"."url" as "imageUrl", "article"."updated_at" as "updatedAt" from "article" inner join "blog" on "blog"."id" = "article"."blog_id" left join "media" on "media"."id" = "article"."image_media_id"{wh} order by coalesce("article"."published_at", "article"."updated_at") desc, "article"."id" desc limit {lim} offset {off}"#),
        &s.refs(),
    )
    .await
    .map_err(db_err)?;
    Ok(V::obj().set("rows", V::A(rows.iter().map(kit::obj).collect())).set("total", total as i64).build())
}

/// `pages.list`: every page, newest change first, with its body.
pub async fn pages_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: one store's pages (a settings-sized table), as listPages reads them
    kit::list(ctx, r#"select "id" as "id", "handle" as "handle", "title" as "title", "template_suffix" as "templateSuffix", "published_at" as "publishedAt", "updated_at" as "updatedAt", "body" as "body" from "page" order by "page"."updated_at" desc"#, &[]).await
}

/// `pages.get` (`getPage`): the row or null.
pub async fn pages_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let p = id(&i.uuid("id")?)?;
    kit::table_one(ctx, &super::tables::PAGE, r#"where "page"."id" = $1"#, &[&p]).await
}

/// `navigation.list` (`listMenus`).
pub async fn menus(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: one store's menus, as listMenus reads them
    kit::list(ctx, r#"select "id" as "id", "title" as "title", "handle" as "handle", jsonb_array_length(jsonb_path_query_array("navigation_menu"."items", 'strict $.**.id')) as "itemCount", coalesce((select string_agg(t.e->>'title', ', ' order by t.n) from jsonb_array_elements("navigation_menu"."items") with ordinality as t(e, n)), '') as "topItems", "updated_at" as "updatedAt" from "navigation_menu" order by "navigation_menu"."title" asc"#, &[]).await
}

/// `navigation.get` (`getMenu`): the row or null.
pub async fn menu(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let m = id(&i.uuid("id")?)?;
    kit::table_one(ctx, &super::tables::NAVIGATION_MENU, r#"where "navigation_menu"."id" = $1"#, &[&m]).await
}

/// `navigation.settings` (`parseNavigationSettings(store.navigation)`).
pub async fn nav_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = super::query_opt_c(ctx, r#"select "navigation" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<serde_json::Value> = row.and_then(|r| r.get(0));
    let fallback = || V::obj().set("main", V::Null).set("footer", V::A(vec![])).build();
    let Some(serde_json::Value::Object(o)) = raw else { return Ok(fallback()) };
    let trim = |s: &str| s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').to_string();
    let main = match o.get("main") {
        None | Some(serde_json::Value::Null) => V::Null,
        Some(serde_json::Value::String(s)) if !trim(s).is_empty() => V::S(trim(s)),
        _ => return Ok(fallback()),
    };
    let footer = match o.get("footer") {
        None => vec![],
        Some(serde_json::Value::Array(a)) if a.len() <= 8 => {
            let mut out = vec![];
            for x in a {
                match x.as_str().map(trim) {
                    Some(t) if !t.is_empty() => out.push(V::S(t)),
                    _ => return Ok(fallback()),
                }
            }
            out
        }
        _ => return Ok(fallback()),
    };
    Ok(V::obj().set("main", main).set("footer", V::A(footer)).build())
}

/// `redirects.list` (`listRedirects`).
pub async fn redirects(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, 10_000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(50);
    let query = i.opt_str("query", 0, 200)?;
    let sort = i.opt_enum("sort", &["path", "newest"])?.unwrap_or_else(|| "newest".into());
    let q = query.filter(|q| !q.is_empty());
    let order = if sort == "path" { r#""url_redirect"."path" asc"# } else { r#""url_redirect"."created_at" desc"# };
    let t = &super::tables::URL_REDIRECT;
    let (total, items) = match q {
        Some(q) => {
            let like = format!("%{q}%");
            let w = r#"where ("url_redirect"."path" ilike $1 or "url_redirect"."target" ilike $1)"#;
            let total = kit::int(ctx, r#"select count(*)::int from "url_redirect" where ("url_redirect"."path" ilike $1 or "url_redirect"."target" ilike $1)"#, &[&like]).await?;
            (total, kit::table_rows(ctx, t, &format!(r#"{w} order by {order}, "url_redirect"."id" asc limit $2 offset $3"#), &[&like, &per, &((page - 1) * per)]).await?)
        }
        None => {
            // rust-api-ok: a count, one row
            let total = kit::int(ctx, r#"select count(*)::int from "url_redirect""#, &[]).await?;
            (total, kit::table_rows(ctx, t, &format!(r#"order by {order}, "url_redirect"."id" asc limit $1 offset $2"#), &[&per, &((page - 1) * per)]).await?)
        }
    };
    Ok(kit::page(items, total))
}
