//! /llms.txt, byte-for-byte like the Next.js storefront: app/-s/[storeId]/llms.txt/route.ts and
//! llmsTxt() in lib/seo-files.ts, copy from data/seo.ts (seoContent.llms, LLMS_PRODUCT_LIMIT).
pub(crate) mod js;
mod knowledge;

use crate::seo::{
    normalise_redirect_path, page_index_path, Q_ARTICLES, Q_BLOGS, Q_COLLECTIONS, Q_PAGES, Q_PRODUCTS,
    Q_REDIRECTS, SET_STORE,
};
use crate::{text, AnyErr, AppState};
use axum::{http::StatusCode, response::Response};
use js::{collapse, format_inr, js_trim};
use serde_json::Value;
use std::collections::HashSet;
use uuid::Uuid;

const LLMS_PRODUCT_LIMIT: usize = 200;
const Q_STORE: &str = "select name, preferences from store where id = $1";
/// publishedKnowledge (packages/core/src/inbox/knowledge.ts), KNOWLEDGE_ENTRIES_MAX = 200.
const Q_KNOWLEDGE: &str = "select title, answer from inbox_knowledge where published = true \
  order by position asc, title asc limit 200";

/// One index entry: path, title (blog entries have none) and the lowest price.
struct Entry {
    path: String,
    title: Option<String>,
    from_paise: Option<i32>,
}

struct Loaded {
    name: String,
    description: String,
    facts: Vec<String>,
    products: Vec<Entry>,
    collections: Vec<Entry>,
    pages: Vec<Entry>,
    blog: Vec<Entry>,
}

async fn load(st: &AppState, store: Uuid) -> Result<Loaded, AnyErr> {
    let c = st.pool.get().await?;
    let set = c.prepare_cached(SET_STORE).await?;
    let qs = c.prepare_cached(Q_STORE).await?;
    let qk = c.prepare_cached(Q_KNOWLEDGE).await?;
    let qp = c.prepare_cached(Q_PRODUCTS).await?;
    let qc = c.prepare_cached(Q_COLLECTIONS).await?;
    let qg = c.prepare_cached(Q_PAGES).await?;
    let qb = c.prepare_cached(Q_BLOGS).await?;
    let qa = c.prepare_cached(Q_ARTICLES).await?;
    let qr = c.prepare_cached(Q_REDIRECTS).await?;
    let sid = store.to_string();
    let cat = crate::market::catalog_setting();
    let p_set: &[&(dyn tokio_postgres::types::ToSql + Sync)] = &[&sid, &cat];
    let p_store: &[&(dyn tokio_postgres::types::ToSql + Sync)] = &[&store];
    let r = tokio::try_join!(
        c.batch_execute("begin"),
        c.query(&set, p_set),
        c.query(&qs, p_store),
        c.query(&qk, &[]),
        c.query(&qp, &[]),
        c.query(&qc, &[]),
        c.query(&qg, &[]),
        c.query(&qb, &[]),
        c.query(&qa, &[]),
        c.query(&qr, &[]),
    );
    let (_, _, srow, know, products, collections, pages, blogs, articles, redirects) = match r {
        Ok(v) => {
            c.batch_execute("commit").await?;
            v
        }
        Err(e) => {
            let _ = c.batch_execute("rollback").await;
            return Err(e.into());
        }
    };
    drop(c);
    let name: String = srow.first().map(|r| r.get(0)).unwrap_or_default();
    let prefs: Option<Value> = srow.first().and_then(|r| r.get::<_, Option<Value>>(1));
    let mut facts = knowledge::published_fact_lines(prefs.as_ref());
    facts.extend(know.iter().map(|r| format!("{}: {}", r.get::<_, String>(0), r.get::<_, String>(1))));

    let redirected: HashSet<String> = redirects.iter().map(|r| r.get::<_, String>(0)).collect();
    let keep = |list: Vec<Entry>| -> Vec<Entry> {
        if redirected.is_empty() {
            return list;
        }
        list.into_iter().filter(|e| !redirected.contains(&normalise_redirect_path(&e.path))).collect()
    };
    let titled = |prefix: &str, r: &tokio_postgres::Row| Entry {
        path: format!("{prefix}{}", r.get::<_, String>(0)),
        title: Some(r.get(1)),
        from_paise: None,
    };
    let products = products
        .iter()
        .map(|r| Entry { from_paise: r.get(3), ..titled("/products/", r) })
        .collect();
    let collections = collections.iter().map(|r| titled("/collections/", r)).collect();
    let pages = pages
        .iter()
        .filter_map(|r| {
            page_index_path(&r.get::<_, String>(0)).map(|path| Entry { path, title: Some(r.get(1)), from_paise: None })
        })
        .collect();
    let mut blog: Vec<Entry> = blogs
        .iter()
        .map(|r| Entry { path: format!("/blogs/{}", r.get::<_, String>(0)), title: None, from_paise: None })
        .collect();
    blog.extend(articles.iter().map(|r| Entry {
        path: format!("/blogs/{}/{}", r.get::<_, String>(0), r.get::<_, String>(1)),
        title: None,
        from_paise: None,
    }));
    Ok(Loaded {
        name,
        description: js::seo_description(prefs.as_ref()),
        facts,
        products: keep(products),
        collections: keep(collections),
        pages: keep(pages),
        blog: keep(blog),
    })
}

/// Markdown bullet, keeping a title from breaking the list or the link syntax.
fn bullet(origin: &str, e: &Entry, note: Option<String>) -> String {
    let raw = e.title.as_deref().unwrap_or(&e.path);
    let title = collapse(raw, &['[', ']']);
    let title = js_trim(&title);
    match note {
        Some(n) => format!("- [{title}]({origin}{}): {n}", e.path),
        None => format!("- [{title}]({origin}{})", e.path),
    }
}

fn llms_txt(origin: &str, l: &Loaded) -> String {
    let shown = &l.products[..l.products.len().min(LLMS_PRODUCT_LIMIT)];
    let hidden = l.products.len() - shown.len();
    let mut out: Vec<String> = Vec::new();
    let section = |out: &mut Vec<String>, heading: &str, lines: Vec<String>| {
        if !lines.is_empty() {
            out.push(format!("## {heading}"));
            out.push(String::new());
            out.extend(lines);
            out.push(String::new());
        }
    };
    out.push(format!("# {}", l.name));
    out.push(String::new());
    if !l.description.is_empty() {
        out.push(format!("> {}", collapse(&l.description, &[])));
        out.push(String::new());
    }
    section(&mut out, "About the store", l.facts.iter().map(|f| format!("- {}", collapse(f, &[]))).collect());
    section(&mut out, "Collections", l.collections.iter().map(|c| bullet(origin, c, None)).collect());
    let mut product_lines: Vec<String> = shown
        .iter()
        .map(|p| bullet(origin, p, p.from_paise.map(|v| format!("from {}", format_inr(v as i64)))))
        .collect();
    if hidden > 0 {
        product_lines.push(format!("And {hidden} more products: see the sitemap."));
    }
    section(&mut out, "Products", product_lines);
    section(&mut out, "Pages", l.pages.iter().map(|p| bullet(origin, p, None)).collect());
    section(&mut out, "Blog", l.blog.iter().map(|b| bullet(origin, b, None)).collect());
    section(
        &mut out,
        "For AI agents",
        vec![
            format!(
                "- Search products, prices, stock and store policies live over MCP (read-only, no sign-in): {origin}/api/mcp"
            ),
            format!("- Every product page has a Markdown copy: add .md to its URL ({origin}/products/<handle>.md)"),
        ],
    );
    out.push("## Sitemap".into());
    out.push(String::new());
    out.push(format!("- [sitemap.xml]({origin}/sitemap.xml)"));
    out.push(String::new());
    out.join("\n")
}

/// The answer for `path`, or None when the path is not one of this module's.
pub async fn route(
    st: &AppState,
    store: Uuid,
    origin: &str,
    path: &str,
    _query: &str,
    _head: bool,
) -> Option<Result<Response, AnyErr>> {
    if path != "/llms.txt" {
        return None;
    }
    Some(answer(st, store, origin).await)
}

async fn answer(st: &AppState, store: Uuid, origin: &str) -> Result<Response, AnyErr> {
    if !st.lock_for(store).await?.ai {
        // `new Response('Not found', { status: 404 })`: the Fetch default content type.
        return Ok(text(StatusCode::NOT_FOUND, "text/plain;charset=UTF-8", "Not found".into()));
    }
    let loaded = load(st, store).await?;
    let mut r = text(StatusCode::OK, "text/markdown; charset=utf-8", llms_txt(origin, &loaded));
    r.headers_mut().insert("cache-control", "public, max-age=3600".parse().unwrap());
    Ok(r)
}
