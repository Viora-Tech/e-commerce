//! Ports of apps/storefront/src/lib/seo-files.ts (robotsTxt, loadStoreIndex, sitemapXml,
//! emptySitemapXml), data/seo.ts constants and lib/storefront-gate.ts (the crawler part).
use crate::{text, AnyErr, AppState};
use axum::{http::StatusCode, response::Response};
use chrono::{DateTime, Utc};
use deadpool_postgres::Pool;
use serde_json::Value;
use std::collections::HashSet;
use uuid::Uuid;

/// `withStore`: the store, and the request's market catalog (`crate::market::catalog_setting`,
/// empty when every product is sold, like an unset `app.catalog_id`).
pub const SET_STORE: &str = "select set_config('app.store_id', $1, true), set_config('app.catalog_id', $2, true)";

#[derive(Clone, Copy, Debug)]
pub struct Lock {
    pub search: bool,
    pub ai: bool,
}

const ROBOTS_DISALLOW: &[&str] = &[
    "/cart", "/checkout", "/account", "/search", "/documents", "/theme-actions/",
    "/newsletter/confirm/", "/unsubscribe/", "/cod/", "/api/",
];
const ROBOTS_ALLOW: &[&str] = &["/api/page-styles/", "/api/islands/", "/api/hono-island/"];
const AI_CRAWLERS: &[&str] = &[
    "GPTBot", "ChatGPT-User", "OAI-SearchBot", "ClaudeBot", "Claude-SearchBot", "Claude-User",
    "anthropic-ai", "Google-Extended", "Applebot-Extended", "PerplexityBot", "Perplexity-User",
    "CCBot", "Bytespider", "meta-externalagent", "Amazonbot",
];
const SHADOWED_PAGE_HANDLES: &[&str] = &["wishlist"];
const POLICY_TYPES: &[&str] = &[
    "refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information",
];

/// parsePreferences, only the parts robots/sitemap read: password.enabled and indexing.*.
/// Each part falls back to its defaults on its own when it is invalid (zod safeParse per part).
fn lock_from_preferences(prefs: Option<&Value>) -> Lock {
    let obj = prefs.and_then(|v| v.as_object());
    let part = |k: &str| obj.and_then(|o| o.get(k));
    // PasswordSchema: enabled bool (default false), password string <= 100, message string,
    // refine: enabled => password.trim().length >= 4.
    let enabled = match part("password") {
        None | Some(Value::Null) => false,
        Some(Value::Object(p)) => {
            let en = match p.get("enabled") {
                None => Some(false),
                Some(Value::Bool(b)) => Some(*b),
                _ => None,
            };
            let pw = match p.get("password") {
                None => Some(String::new()),
                Some(Value::String(s)) if s.chars().count() <= 100 => Some(s.clone()),
                _ => None,
            };
            let msg_ok = matches!(p.get("message"), None | Some(Value::String(_)));
            match (en, pw) {
                (Some(en), Some(pw)) if msg_ok && (!en || pw.trim().chars().count() >= 4) => en,
                _ => false,
            }
        }
        _ => false,
    };
    let (search_engines, ai_crawlers) = match part("indexing") {
        Some(Value::Object(i)) => {
            let se = match i.get("searchEngines") {
                None => Some(true),
                Some(Value::Bool(b)) => Some(*b),
                _ => None,
            };
            let ai = match i.get("aiCrawlers") {
                None => Some(true),
                Some(Value::Bool(b)) => Some(*b),
                _ => None,
            };
            match (se, ai) {
                (Some(a), Some(b)) => (a, b),
                _ => (true, true),
            }
        }
        _ => (true, true),
    };
    let search = !enabled && search_engines;
    Lock { search, ai: search && ai_crawlers }
}

pub async fn load_lock(pool: &Pool, store: Uuid) -> Result<Lock, AnyErr> {
    let c = pool.get().await?;
    let set = c.prepare_cached(SET_STORE).await?;
    let q = c.prepare_cached("select preferences from store where id = $1").await?;
    let sid = store.to_string();
    let cat = crate::market::catalog_setting();
    let p1: &[&(dyn tokio_postgres::types::ToSql + Sync)] = &[&sid, &cat];
    let p2: &[&(dyn tokio_postgres::types::ToSql + Sync)] = &[&store];
    let r = tokio::try_join!(c.batch_execute("begin"), c.query(&set, p1), c.query(&q, p2));
    let rows = match r {
        Ok((_, _, rows)) => {
            c.batch_execute("commit").await?;
            rows
        }
        Err(e) => {
            let _ = c.batch_execute("rollback").await;
            return Err(e.into());
        }
    };
    let prefs: Option<Value> = rows.first().and_then(|r| r.get::<_, Option<Value>>(0));
    Ok(lock_from_preferences(prefs.as_ref()))
}

pub fn robots_txt(origin: &str, l: Lock) -> String {
    if !l.search {
        return "User-agent: *\nDisallow: /\n".into();
    }
    let mut lines: Vec<String> = Vec::new();
    if !l.ai {
        for b in AI_CRAWLERS {
            lines.push(format!("User-agent: {b}"));
        }
        lines.push("Disallow: /".into());
        lines.push(String::new());
    }
    lines.push("User-agent: *".into());
    lines.push("Allow: /".into());
    for p in ROBOTS_ALLOW {
        lines.push(format!("Allow: {p}"));
    }
    for p in ROBOTS_DISALLOW {
        lines.push(format!("Disallow: {p}"));
    }
    lines.push(String::new());
    lines.push(format!("Sitemap: {origin}/sitemap.xml"));
    lines.push(String::new());
    lines.join("\n")
}

pub async fn robots(st: &AppState, store: Uuid, origin: &str) -> Result<Response, AnyErr> {
    let l = st.lock_for(store).await?;
    let mut r = text(StatusCode::OK, "text/plain; charset=utf-8", robots_txt(origin, l));
    r.headers_mut().insert("cache-control", "public, max-age=3600".parse().unwrap());
    Ok(r)
}

#[derive(Clone, Copy, PartialEq)]
pub enum Part {
    Products,
    Collections,
    Pages,
    Blogs,
}

struct Entry {
    path: String,
    updated_at: Option<DateTime<Utc>>,
    /// Product pictures for the image sitemap (`<image:loc>`), in gallery order.
    images: Vec<String>,
}

struct Index {
    products: Vec<Entry>,
    collections: Vec<Entry>,
    pages: Vec<Entry>,
    blog: Vec<Entry>,
}

// Same SQL as the Drizzle queries in loadStoreIndex / blogSitemapEntries (RLS adds the store).
pub(crate) const Q_PRODUCTS: &str = "select p.handle, p.title, p.updated_at, min(v.price_paise) \
  from product p left join variant v on v.product_id = p.id and v.archived_at is null and v.hidden_on_store = false \
  where p.status = 'active' and p.is_system_test = false group by p.id order by p.title asc";
/// `Q_PRODUCTS` with the product's id last, for its pictures.
const Q_PRODUCTS_IDS: &str = "select p.handle, p.title, p.updated_at, min(v.price_paise), p.id \
  from product p left join variant v on v.product_id = p.id and v.archived_at is null and v.hidden_on_store = false \
  where p.status = 'active' and p.is_system_test = false group by p.id order by p.title asc";
pub(crate) const Q_COLLECTIONS: &str = "select c.handle, c.title, c.updated_at from collection c \
  where c.status = 'active' and exists (select cp.id from collection_product cp \
  inner join product p on p.id = cp.product_id where cp.collection_id = c.id and p.status = 'active') \
  order by c.title asc";
pub(crate) const Q_PAGES: &str = "select handle, title, updated_at from page where published_at is not null order by title asc";
pub(crate) const Q_BLOGS: &str = "select handle, updated_at from blog";
pub(crate) const Q_ARTICLES: &str = "select b.handle, a.handle, a.updated_at from article a \
  inner join blog b on b.id = a.blog_id \
  where a.status <> 'draft' and a.published_at is not null and a.published_at <= now()";
pub(crate) const Q_REDIRECTS: &str = "select path from url_redirect";
/// `loadStoreIndex`'s pictures: active products' media in gallery order (videos left out later).
const Q_PICTURES: &str = "select pm.product_id, m.url, m.content_type from product_media pm \
  inner join media m on m.id = pm.media_id inner join product p on p.id = pm.product_id \
  where p.status = 'active' order by pm.product_id asc, pm.position asc, pm.id asc";
/// `SITEMAP_IMAGES`.
const SITEMAP_IMAGES: usize = 10;

/// packages/core/src/redirects/paths.ts normaliseRedirectPath, for our own entry paths.
pub fn normalise_redirect_path(input: &str) -> String {
    let mut value = input.trim().to_string();
    let lower = value.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        // new URL(value).pathname; our entry paths never take this branch.
        let after = &value[value.find("//").unwrap() + 2..];
        value = match after.find('/') {
            Some(i) => after[i..].to_string(),
            None => "/".into(),
        };
    }
    value = value.split(['?', '#']).next().unwrap_or("").to_string();
    value = decode_uri(&value).unwrap_or(value);
    if !value.starts_with('/') {
        value = format!("/{value}");
    }
    while value.contains("//") {
        value = value.replace("//", "/");
    }
    if value.len() > 1 {
        value = value.trim_end_matches('/').to_string();
    }
    value.to_lowercase()
}

/// JS decodeURI: decodes escapes except the reserved set; None when malformed.
fn decode_uri(s: &str) -> Option<String> {
    if !s.contains('%') {
        return Some(s.to_string());
    }
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    let hex = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
    while i < b.len() {
        if b[i] == b'%' {
            let h = hex(*b.get(i + 1)?)?;
            let l = hex(*b.get(i + 2)?)?;
            let byte = h * 16 + l;
            if byte < 0x80 && b";/?:@&=+$,#".contains(&byte) {
                out.extend_from_slice(&b[i..i + 3]);
            } else {
                out.push(byte);
            }
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

pub(crate) fn page_index_path(handle: &str) -> Option<String> {
    if POLICY_TYPES.contains(&handle) {
        return Some(format!("/policies/{handle}"));
    }
    if SHADOWED_PAGE_HANDLES.contains(&handle) {
        None
    } else {
        Some(format!("/pages/{handle}"))
    }
}

async fn load_store_index(pool: &Pool, store: Uuid) -> Result<Index, AnyErr> {
    let c = pool.get().await?;
    let set = c.prepare_cached(SET_STORE).await?;
    let qp = c.prepare_cached(Q_PRODUCTS_IDS).await?;
    let qc = c.prepare_cached(Q_COLLECTIONS).await?;
    let qg = c.prepare_cached(Q_PAGES).await?;
    let qb = c.prepare_cached(Q_BLOGS).await?;
    let qa = c.prepare_cached(Q_ARTICLES).await?;
    let qr = c.prepare_cached(Q_REDIRECTS).await?;
    let qi = c.prepare_cached(Q_PICTURES).await?;
    let sid = store.to_string();
    let cat = crate::market::catalog_setting();
    let p1: &[&(dyn tokio_postgres::types::ToSql + Sync)] = &[&sid, &cat];
    // One round trip: begin, set_config and all six reads pipelined on one connection.
    let r = tokio::try_join!(
        c.batch_execute("begin"),
        c.query(&set, p1),
        c.query(&qp, &[]),
        c.query(&qc, &[]),
        c.query(&qg, &[]),
        c.query(&qb, &[]),
        c.query(&qa, &[]),
        c.query(&qr, &[]),
        c.query(&qi, &[]),
    );
    let (_, _, products, collections, pages, blogs, articles, redirects, pictures) = match r {
        Ok(v) => {
            c.batch_execute("commit").await?;
            v
        }
        Err(e) => {
            let _ = c.batch_execute("rollback").await;
            return Err(e.into());
        }
    };
    let redirected: HashSet<String> = redirects.iter().map(|r| r.get::<_, String>(0)).collect();
    let keep = |list: Vec<Entry>| -> Vec<Entry> {
        if redirected.is_empty() {
            return list;
        }
        list.into_iter().filter(|e| !redirected.contains(&normalise_redirect_path(&e.path))).collect()
    };
    let mut images_of: std::collections::HashMap<Uuid, Vec<String>> = std::collections::HashMap::new();
    for r in &pictures {
        if r.get::<_, Option<String>>(2).is_some_and(|t| t.starts_with("video/")) {
            continue;
        }
        let list = images_of.entry(r.get(0)).or_default();
        if list.len() < SITEMAP_IMAGES {
            list.push(r.get(1));
        }
    }
    let products = products
        .iter()
        .map(|r| Entry {
            path: format!("/products/{}", r.get::<_, String>(0)),
            updated_at: r.get(2),
            images: images_of.remove(&r.get::<_, Uuid>(4)).unwrap_or_default(),
        })
        .collect();
    let collections = collections
        .iter()
        .map(|r| Entry { path: format!("/collections/{}", r.get::<_, String>(0)), updated_at: r.get(2), images: vec![] })
        .collect();
    let pages = pages
        .iter()
        .filter_map(|r| {
            page_index_path(&r.get::<_, String>(0)).map(|path| Entry { path, updated_at: r.get(2), images: vec![] })
        })
        .collect();
    let mut blog: Vec<Entry> = blogs
        .iter()
        .map(|r| Entry { path: format!("/blogs/{}", r.get::<_, String>(0)), updated_at: r.get(1), images: vec![] })
        .collect();
    blog.extend(articles.iter().map(|r| Entry {
        path: format!("/blogs/{}/{}", r.get::<_, String>(0), r.get::<_, String>(1)),
        updated_at: r.get(2),
        images: vec![],
    }));
    Ok(Index { products: keep(products), collections: keep(collections), pages: keep(pages), blog: keep(blog) })
}

/// Date.prototype.toISOString: milliseconds (truncated), always Z.
pub fn iso(d: &DateTime<Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn xml_escape(v: &str, out: &mut String) {
    for c in v.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
}

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">";
/// `sitemapXml`'s head, with Google's image extension.
const HEAD_IMAGES: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\" xmlns:image=\"http://www.google.com/schemas/sitemap-image/1.1\">";

/// `absoluteUrl`: a picture's address on `origin` (media URLs are absolute or rooted).
fn absolute_url(url: &str, origin: &str) -> String {
    let lower = url.get(..8).unwrap_or(url).to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        url.to_string()
    } else if url.starts_with("//") {
        format!("https:{url}")
    } else if url.starts_with('/') {
        format!("{origin}{url}")
    } else {
        format!("{origin}/{url}")
    }
}

fn sitemap_xml(origin: &str, index: &Index, part: Option<Part>) -> String {
    let root = Entry { path: "/".into(), updated_at: None, images: vec![] };
    let all = Entry { path: "/collections".into(), updated_at: None, images: vec![] };
    let mut entries: Vec<&Entry> = Vec::new();
    match part {
        Some(Part::Products) => entries.extend(&index.products),
        Some(Part::Collections) => {
            entries.push(&all);
            entries.extend(&index.collections);
        }
        Some(Part::Pages) => entries.extend(&index.pages),
        Some(Part::Blogs) => entries.extend(&index.blog),
        None => {
            entries.push(&root);
            entries.push(&all);
            entries.extend(&index.collections);
            entries.extend(&index.products);
            entries.extend(&index.pages);
            entries.extend(&index.blog);
        }
    }
    let mut out = String::with_capacity(128 + entries.len() * 128);
    out.push_str(HEAD_IMAGES);
    for e in entries {
        out.push_str("\n<url><loc>");
        xml_escape(origin, &mut out);
        xml_escape(&e.path, &mut out);
        out.push_str("</loc>");
        if let Some(d) = &e.updated_at {
            out.push_str("<lastmod>");
            out.push_str(&iso(d));
            out.push_str("</lastmod>");
        }
        for u in &e.images {
            out.push_str("<image:image><image:loc>");
            xml_escape(&absolute_url(u, origin), &mut out);
            out.push_str("</image:loc></image:image>");
        }
        out.push_str("</url>");
    }
    out.push_str("\n</urlset>");
    out
}

pub async fn sitemap(st: &AppState, store: Uuid, origin: &str, part: Option<Part>) -> Result<Response, AnyErr> {
    let body = if !st.lock_for(store).await?.search {
        format!("{HEAD}\n</urlset>")
    } else {
        sitemap_xml(origin, &load_store_index(&st.pool, store).await?, part)
    };
    let mut r = text(StatusCode::OK, "application/xml; charset=utf-8", body);
    r.headers_mut().insert("cache-control", "public, max-age=3600".parse().unwrap());
    Ok(r)
}

#[cfg(test)]
mod image_sitemap_tests {
    use super::*;

    #[test]
    fn product_urls_list_their_pictures() {
        let p = Entry { path: "/products/aria".into(), updated_at: None, images: vec!["https://cdn/a&b.webp".into(), "/media/b.png".into()] };
        let index = Index { products: vec![p], collections: vec![], pages: vec![], blog: vec![] };
        let xml = sitemap_xml("https://waimers.in", &index, Some(Part::Products));
        assert!(xml.contains("xmlns:image=\"http://www.google.com/schemas/sitemap-image/1.1\""));
        assert!(xml.contains("<url><loc>https://waimers.in/products/aria</loc><image:image><image:loc>https://cdn/a&amp;b.webp</image:loc></image:image><image:image><image:loc>https://waimers.in/media/b.png</image:loc></image:image></url>"));
    }
}
