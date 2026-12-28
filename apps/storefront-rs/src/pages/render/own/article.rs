//! The article page's `MainArticle` (own/article.ts): data, the section, its head.
use super::super::main_product::html::{esc, icon};
use super::blog::{article_excerpt, format_article_date, iso, js, rich_text_to_text};
use super::{picture, richtext};
use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::Value as Json;
use uuid::Uuid;

pub struct Neighbour {
    pub title: String,
    pub handle: String,
}

pub struct Article {
    pub blog_title: String,
    pub blog_path: String,
    pub url: String,
    pub title: String,
    pub author: String,
    pub tags: Vec<String>,
    pub published_at: String,
    pub date_label: String,
    pub reading_time: String,
    pub image_url: Option<String>,
    pub image_variants: Option<serde_json::Map<String, Json>>,
    pub image_alt: Option<String>,
    pub body: Json,
    pub previous: Option<Neighbour>,
    pub next: Option<Neighbour>,
}

pub struct Loaded {
    pub article: Article,
    pub suffix: String,
    pub seo: super::OwnSeo,
}

const PILL: &str = "rounded-full border border-line px-3 py-1 text-ink hover:border-ink";

/// `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `readingMinutes`: about 200 words a minute, never less than one.
fn reading_minutes(body: &Json) -> i64 {
    let words = rich_text_to_text(body).split(|c: char| c.is_whitespace() || c == '\u{feff}').filter(|w| !w.is_empty()).count();
    ((words as f64 / 200.0).round() as i64).max(1)
}

fn share(url: &str, title: &str) -> String {
    let u = encode_uri_component(url);
    let t = encode_uri_component(title);
    let targets = [
        ("Share on X", "X", format!("https://x.com/intent/post?url={u}&text={t}")),
        ("Share on Facebook", "Facebook", format!("https://www.facebook.com/sharer/sharer.php?u={u}")),
        ("Share on WhatsApp", "WhatsApp", format!("https://wa.me/?text={t}%20{u}")),
        ("Share by email", "Email", format!("mailto:?subject={t}&body={u}")),
    ];
    let links: String = targets
        .iter()
        .map(|(label, short, href)| format!("<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\" aria-label=\"{}\" class=\"{PILL}\">{}</a>", esc(href), esc(label), esc(short)))
        .collect();
    format!("<div class=\"flex flex-wrap items-center gap-2 border-t border-line pt-6 text-sm\"><span class=\"text-muted\">Share</span>{links}</div>")
}

fn neighbours(blog_path: &str, previous: Option<&Neighbour>, next: Option<&Neighbour>) -> String {
    if previous.is_none() && next.is_none() {
        return String::new();
    }
    let prev = match previous {
        Some(p) => format!(
            "<a href=\"{}\" class=\"flex flex-col gap-1 text-sm text-ink hover:underline\"><span class=\"text-caption text-muted\">Older post</span><span class=\"text-ink\">{}</span></a>",
            esc(&format!("{blog_path}/{}", p.handle)),
            esc(&p.title)
        ),
        None => "<span></span>".into(),
    };
    let after = match next {
        Some(n) => format!(
            "<a href=\"{}\" class=\"flex flex-col gap-1 text-right text-sm text-ink hover:underline\"><span class=\"text-caption text-muted\">Newer post</span><span class=\"text-ink\">{}</span></a>",
            esc(&format!("{blog_path}/{}", n.handle)),
            esc(&n.title)
        ),
        None => String::new(),
    };
    format!("<nav class=\"grid gap-4 sm:grid-cols-2\" aria-label=\"All posts\">{prev}{after}</nav>")
}

/// `articleMainHtml`; none when the picture cannot be drawn plain.
pub fn html(a: &Article) -> Option<String> {
    let picture = match a.image_url.as_deref().filter(|u| !u.is_empty()) {
        Some(u) => picture::html(
            &picture::Image { url: u, variants: a.image_variants.as_ref(), thumbhash: None, width: None },
            &picture::Opts { alt: a.image_alt.as_deref().unwrap_or(""), class: Some("article-page__image"), fill: true, eager: true, high: false, sizes: Some("(min-width: 64rem) 64rem, 100vw") },
        )?,
        None => String::new(),
    };
    let tags = if a.tags.is_empty() {
        String::new()
    } else {
        let pills: String = a
            .tags
            .iter()
            .map(|t| format!("<a href=\"{}\" class=\"{PILL}\">{}</a>", esc(&format!("{}?tag={}", a.blog_path, encode_uri_component(t))), esc(t)))
            .collect();
        format!("<p class=\"flex flex-wrap items-center gap-2 text-sm\"><span class=\"text-muted\">Tagged</span>{pills}</p>")
    };
    let tag = a.tags.first().map(|t| format!("<span class=\"article-page__tag\">{}</span>", esc(t))).unwrap_or_default();
    let meta = format!(
        "<p class=\"article-page__meta\">{tag}<time dateTime=\"{}\">{}</time><span aria-hidden=\"true\">·</span><span>{}</span></p>",
        esc(&a.published_at),
        esc(&a.date_label),
        esc(&a.reading_time)
    );
    let byline = if a.author.is_empty() { String::new() } else { format!("<p class=\"article-page__byline\">{}</p>", esc(&format!("By {}", a.author))) };
    let body = if body_truthy(&a.body) { richtext::block_html(&a.body, "rte text-ink") } else { String::new() };
    Some(format!(
        "<div class=\"page-width\"><article class=\"article-page\"><a href=\"{}\" class=\"article-page__back\">{}{}</a><header class=\"article-page__header\">{meta}<h1 class=\"section-title\">{}</h1>{byline}</header>{picture}{body}{tags}{}{}</article></div>",
        esc(&a.blog_path),
        icon("arrow-right", 14),
        esc(&format!("Back to {}", a.blog_title)),
        esc(&a.title),
        share(&a.url, &a.title),
        neighbours(&a.blog_path, a.previous.as_ref(), a.next.as_ref()),
    ))
}

/// JavaScript truthiness of the stored body (`post.body ? ... : null`).
fn body_truthy(v: &Json) -> bool {
    match v {
        Json::Null => false,
        Json::Bool(b) => *b,
        Json::String(s) => !s.is_empty(),
        Json::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        _ => true,
    }
}

/// `article:*` Open Graph tags (`articleHead`).
fn article_head(published_at: &str, author: &str, tags: &[String]) -> String {
    let m = |p: &str, v: &str| format!("<meta property=\"{p}\" content=\"{}\">", esc(v));
    let mut out = m("article:published_time", published_at);
    if !author.is_empty() {
        out.push_str(&m("article:author", author));
    }
    for t in tags {
        out.push_str(&m("article:tag", t));
    }
    out
}

/// `loadPlainArticle`; `Err` with Next's skip reason.
pub async fn load(tx: &Tx<'_>, blog_handle: &str, handle: &str, query: &str, origin: &str) -> Result<Result<Loaded, &'static str>, AnyErr> {
    let q = query.strip_prefix('?').unwrap_or(query);
    if form_urlencoded::parse(q.as_bytes()).any(|(k, _)| k == "view") {
        return Ok(Err("article-view"));
    }
    let rows = tx.query("select id, handle, title from blog where handle = $1 limit 1", &[&blog_handle]).await?;
    let Some(b) = rows.first() else { return Ok(Err("not-found")) };
    let blog_id: Uuid = b.get(0);
    let bh: String = b.get(1);
    let blog_title: String = b.get(2);
    let rows = tx
        .query(
            "select a.handle, a.title, a.author, a.excerpt, a.body, a.tags, a.published_at, m.url, m.variants, a.image_alt, s.timezone, \
             a.seo_title, a.seo_description, a.template_suffix, a.updated_at \
             from article a join store s on s.id = a.store_id left join media m on m.id = a.image_media_id \
             where a.blog_id = $1 and a.handle = $2 and a.status <> 'draft' and a.published_at is not null and a.published_at <= now() limit 1",
            &[&blog_id, &handle],
        )
        .await?;
    let Some(r) = rows.first() else { return Ok(Err("not-found")) };
    let Some(published): Option<DateTime<Utc>> = r.get(6) else { return Ok(Err("not-found")) };
    let neighbour = |rows: Vec<tokio_postgres::Row>| rows.first().map(|n| Neighbour { title: n.get(0), handle: n.get(1) });
    let older = tx
        .query(
            "select a.title, a.handle from article a where a.blog_id = $1 and a.status <> 'draft' and a.published_at is not null and a.published_at <= now() \
             and a.published_at < $2 order by a.published_at desc limit 1",
            &[&blog_id, &published],
        )
        .await?;
    let newer = tx
        .query(
            "select a.title, a.handle from article a where a.blog_id = $1 and a.status <> 'draft' and a.published_at is not null and a.published_at <= now() \
             and a.published_at > $2 order by a.published_at asc limit 1",
            &[&blog_id, &published],
        )
        .await?;
    let ah: String = r.get(0);
    let title: String = r.get(1);
    let author: String = r.get::<_, Option<String>>(2).unwrap_or_default();
    let excerpt: Option<String> = r.get(3);
    let body: Json = r.get::<_, Option<Json>>(4).unwrap_or(Json::Null);
    let tags: Vec<String> = r.get::<_, Option<Vec<String>>>(5).unwrap_or_default();
    let image_url: Option<String> = r.get(7);
    let image_variants = r.get::<_, Option<Json>>(8).and_then(|v| v.as_object().cloned());
    let image_alt: Option<String> = r.get(9);
    let zone: String = r.get::<_, Option<String>>(10).unwrap_or_default();
    let seo_title: Option<String> = r.get(11);
    let seo_description: Option<String> = r.get(12);
    let suffix: String = r.get::<_, Option<String>>(13).unwrap_or_default();
    let updated: DateTime<Utc> = r.get(14);

    let blog_path = format!("/blogs/{bh}");
    let path = format!("{blog_path}/{ah}");
    let url = format!("{origin}{path}");
    let published_at = iso(published);
    let description = article_excerpt(excerpt.as_deref(), &body);
    // The graph, keys in Next's order; `undefined` ones left out as JSON.stringify does.
    let mut posting = format!(
        "{{\"@type\":\"BlogPosting\",\"headline\":{},\"description\":{},\"url\":{},\"mainEntityOfPage\":{},\"datePublished\":{},\"dateModified\":{}",
        js(&title),
        js(&description),
        js(&url),
        js(&url),
        js(&published_at),
        js(&iso(updated))
    );
    if let Some(u) = &image_url {
        posting.push_str(&format!(",\"image\":{}", js(u)));
    }
    if !author.is_empty() {
        posting.push_str(&format!(",\"author\":{{\"@type\":\"Person\",\"name\":{}}}", js(&author)));
    }
    if !tags.is_empty() {
        posting.push_str(&format!(",\"keywords\":{}", js(&tags.join(", "))));
    }
    posting.push_str(&format!(",\"isPartOf\":{{\"@type\":\"Blog\",\"name\":{},\"url\":{}}}}}", js(&blog_title), js(&format!("{origin}{blog_path}"))));
    let crumbs = [("Home", "/".to_string()), (blog_title.as_str(), blog_path.clone()), (title.as_str(), path.clone())]
        .iter()
        .enumerate()
        .map(|(i, (name, p))| format!("{{\"@type\":\"ListItem\",\"position\":{},\"name\":{},\"item\":{}}}", i + 1, js(name), js(&format!("{origin}{p}"))))
        .collect::<Vec<_>>()
        .join(",");
    let json_ld = format!("{{\"@context\":\"https://schema.org\",\"@graph\":[{posting},{{\"@type\":\"BreadcrumbList\",\"itemListElement\":[{crumbs}]}}]}}").replace('<', "\\u003c");
    let seo_desc = match seo_description {
        Some(d) => d,
        None => description.clone(),
    };
    let images = image_url.as_ref().map(|u| vec![(u.clone(), image_alt.clone().unwrap_or_else(|| title.clone()))]);
    let seo = super::OwnSeo {
        title: seo_title.unwrap_or_else(|| title.clone()),
        description: Some(seo_desc).filter(|d| !d.is_empty()),
        canonical: path.clone(),
        json_ld: Some(json_ld),
        og_type: "article",
        extra_head: article_head(&published_at, &author, &tags),
        images,
        noindex: false,
        noindex_follow: false,
    };
    let article = Article {
        blog_title,
        blog_path,
        url,
        title,
        author,
        published_at,
        date_label: format_article_date(published, &zone),
        reading_time: format!("{} min read", reading_minutes(&body)),
        tags,
        image_url,
        image_variants,
        image_alt,
        body,
        previous: neighbour(older),
        next: neighbour(newer),
    };
    Ok(Ok(Loaded { article, suffix, seo }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_like_js() {
        assert_eq!(encode_uri_component("a b&c/é~'()"), "a%20b%26c%2F%C3%A9~'()");
    }
}
