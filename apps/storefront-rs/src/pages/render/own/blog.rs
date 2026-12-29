//! The blog page's `MainBlog` (own/blog.ts + own/load.ts): data, the section, its SEO.
use super::super::main_product::html::{esc, icon, js_trim};
use super::picture;
use crate::pages::data::db::Tx;
use crate::pages::data::source::html_to_text;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use regex::Regex;
use serde_json::Value as Json;
use std::sync::OnceLock;
use uuid::Uuid;

const PER_PAGE: i64 = 12;
/// Past this page the list reads nothing (Next shows an empty page there too, as no blog is this long).
const MAX_PAGE: i64 = 100;

#[derive(Clone, Debug, Default)]
pub struct Card {
    pub href: String,
    pub title: String,
    pub excerpt: String,
    pub author: String,
    pub published_at: String,
    pub date_label: String,
    pub image_url: Option<String>,
    pub image_variants: Option<serde_json::Map<String, Json>>,
    pub image_alt: Option<String>,
}

pub struct Blog {
    pub title: String,
    pub intro: Option<String>,
    pub path: String,
    pub cards: Vec<Card>,
    pub tags: Vec<String>,
    pub tag: Option<String>,
    pub page: i64,
    pub pages: i64,
}

pub struct Seo {
    pub title: String,
    pub description: Option<String>,
    pub canonical: String,
    pub json_ld: String,
}

pub struct Loaded {
    pub blog: Blog,
    pub seo: Seo,
}

// ---- text (packages/core/src/blog/text.ts) ----

fn is_html_start(t: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)<[a-z!/]").unwrap()).is_match(t)
}

fn has_tag(t: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)</?[a-z][a-z0-9]*\b[^>]*>").unwrap()).is_match(t)
}

/// `richTextToText`.
pub(super) fn rich_text_to_text(body: &Json) -> String {
    match body {
        Json::Null => String::new(),
        Json::String(s) => {
            let t = js_trim(s);
            if !t.starts_with('{') {
                return if is_html_start(t) { html_to_text(t) } else { t.to_string() };
            }
            match serde_json::from_str::<Json>(t) {
                Ok(v) => rich_text_to_text(&v),
                Err(_) => t.to_string(),
            }
        }
        other => {
            let Some(root) = other.get("root").filter(|r| r.is_object()) else { return String::new() };
            const BLOCK: [&str; 5] = ["paragraph", "heading", "quote", "listitem", "code"];
            fn walk(node: &Json, into: &mut Vec<String>, blocks: &mut Vec<String>) {
                if let Some(t) = node.get("text").and_then(Json::as_str) {
                    into.push(t.to_string());
                }
                for child in node.get("children").and_then(Json::as_array).map(|a| a.as_slice()).unwrap_or(&[]) {
                    if child.get("type").and_then(Json::as_str).is_some_and(|t| BLOCK.contains(&t)) {
                        let mut inner = vec![];
                        walk(child, &mut inner, blocks);
                        let line = js_trim(&inner.concat()).to_string();
                        if !line.is_empty() {
                            blocks.push(line);
                        }
                    } else {
                        walk(child, into, blocks);
                    }
                }
            }
            let mut blocks = vec![];
            let mut loose = vec![];
            walk(root, &mut loose, &mut blocks);
            let tail = js_trim(&loose.concat()).to_string();
            if !tail.is_empty() {
                blocks.push(tail);
            }
            blocks.join("\n")
        }
    }
}

fn collapse(s: &str) -> String {
    s.split(|c: char| c.is_whitespace() || c == '\u{feff}').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

/// `plainLine`.
fn plain_line(v: &Json) -> String {
    let text = rich_text_to_text(v);
    collapse(&if has_tag(&text) { html_to_text(&text) } else { text })
}

/// `articleExcerpt(excerpt, body)`.
pub(crate) fn article_excerpt(excerpt: Option<&str>, body: &Json) -> String {
    if let Some(e) = excerpt.filter(|e| !e.is_empty()) {
        let own = plain_line(&Json::String(e.to_string()));
        if !own.is_empty() {
            return own;
        }
    }
    let text = plain_line(body);
    let units: Vec<u16> = text.encode_utf16().collect();
    if units.len() <= 160 {
        return text;
    }
    let cut: Vec<u16> = units[..160].to_vec();
    let last_space = cut.iter().rposition(|u| *u == b' ' as u16);
    let base = match last_space {
        Some(i) if (i as f64) > 160.0 * 0.6 => String::from_utf16_lossy(&cut[..i]),
        _ => String::from_utf16_lossy(&cut),
    };
    let trimmed = base.trim_end_matches(|c: char| c.is_whitespace() || c == '\u{feff}' || ",.;:".contains(c));
    format!("{trimmed}…")
}

/// `formatArticleDate`: en-IN medium date in the store's time zone (UTC when unknown).
pub fn format_article_date(at: DateTime<Utc>, zone: &str) -> String {
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
    use chrono::Datelike;
    let (d, m, y) = match zone.parse::<chrono_tz::Tz>() {
        Ok(tz) => {
            let l = at.with_timezone(&tz);
            (l.day(), l.month0(), l.year())
        }
        Err(_) => (at.day(), at.month0(), at.year()),
    };
    format!("{d} {} {y}", MONTHS[m as usize])
}

pub(crate) fn iso(at: DateTime<Utc>) -> String {
    at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

pub(super) fn js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

/// `URLSearchParams` serialisation of one pair.
fn form(k: &str, v: &str) -> String {
    form_urlencoded::Serializer::new(String::new()).append_pair(k, v).finish()
}

// ---- data ----


/// `loadPlainBlog`; `Err` with Next's skip reason.
pub async fn load(tx: &Tx<'_>, handle: &str, query: &str, origin: &str) -> Result<Result<Loaded, &'static str>, AnyErr> {
    let q = query.strip_prefix('?').unwrap_or(query);
    if form_urlencoded::parse(q.as_bytes()).any(|(k, _)| k == "view") {
        return Ok(Err("blog-view"));
    }
    let page = crate::products::param(q, "page").and_then(|p| crate::products::parse_int(&p)).filter(|n| *n != 0.0).unwrap_or(1.0).max(1.0) as i64;
    let tag = crate::products::param(q, "tag").map(|t| js_trim(&t).to_string()).filter(|t| !t.is_empty());
    let rows = tx.query("select id, handle, title, seo_title, seo_description from blog where handle = $1 limit 1", &[&handle]).await?;
    let Some(b) = rows.first() else { return Ok(Err("not-found")) };
    let id: Uuid = b.get(0);
    let bh: String = b.get(1);
    let title: String = b.get(2);
    let seo_title: Option<String> = b.get(3);
    let seo_description: Option<String> = b.get(4);
    let posts = tx
        .query(
            "select a.handle, a.title, a.author, a.excerpt, a.body, a.published_at, m.url, m.variants, a.image_alt, s.timezone \
             from article a join store s on s.id = a.store_id left join media m on m.id = a.image_media_id \
             where a.blog_id = $1 and a.status <> 'draft' and a.published_at is not null and a.published_at <= now() \
             and ($2::text is null or $2 = any(a.tags)) \
             order by a.published_at desc, a.id desc limit $3",
            &[&id, &tag, &(page.min(MAX_PAGE) * PER_PAGE)],
        )
        .await?;
    // Next pages with `offset` (`page` is in its URLs); a blog is small, so the rows before the
    // page are read and dropped here, the same work, with the page count capped.
    let skip = ((page - 1) * PER_PAGE) as usize;
    let posts: Vec<_> = if page > MAX_PAGE { vec![] } else { posts.into_iter().skip(skip).collect() };
    let total: i64 = tx
        .query(
            "select count(*) from article a where a.blog_id = $1 and a.status <> 'draft' and a.published_at is not null and a.published_at <= now() \
             and ($2::text is null or $2 = any(a.tags))",
            &[&id, &tag],
        )
        .await?
        .first()
        .map(|r| r.get(0))
        .unwrap_or(0);
    let tags: Vec<String> = tx
        .query(
            "select distinct unnest(a.tags) as tag from article a where a.blog_id = $1 and a.status <> 'draft' and a.published_at is not null and a.published_at <= now() order by 1 limit 500",
            &[&id],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let cards: Vec<Card> = posts
        .iter()
        .map(|r| {
            let ah: String = r.get(0);
            let at: Option<DateTime<Utc>> = r.get(5);
            let at = at.unwrap_or(DateTime::<Utc>::UNIX_EPOCH);
            let body: Option<Json> = r.get(4);
            let zone: String = r.get::<_, Option<String>>(9).unwrap_or_default();
            Card {
                href: format!("/blogs/{bh}/{ah}"),
                title: r.get(1),
                excerpt: article_excerpt(r.get::<_, Option<String>>(3).as_deref(), &body.unwrap_or(Json::Null)),
                author: r.get::<_, Option<String>>(2).unwrap_or_default(),
                published_at: iso(at),
                date_label: format_article_date(at, &zone),
                image_url: r.get(6),
                image_variants: r.get::<_, Option<Json>>(7).and_then(|v| v.as_object().cloned()),
                image_alt: r.get(8),
            }
        })
        .collect();
    let pages = ((total + PER_PAGE - 1) / PER_PAGE).max(1);
    let path = format!("/blogs/{bh}");
    // The graph, keys in Next's order; `undefined` ones left out as JSON.stringify does.
    let posts_ld: Vec<String> = cards
        .iter()
        .map(|c| {
            let mut o = format!("{{\"@type\":\"BlogPosting\",\"headline\":{},\"url\":{},\"datePublished\":{}", js(&c.title), js(&format!("{origin}{}", c.href)), js(&c.published_at));
            if let Some(u) = &c.image_url {
                o.push_str(&format!(",\"image\":{}", js(u)));
            }
            if !c.author.is_empty() {
                o.push_str(&format!(",\"author\":{{\"@type\":\"Person\",\"name\":{}}}", js(&c.author)));
            }
            o + "}"
        })
        .collect();
    let desc_ld = seo_description.as_deref().map(|d| format!(",\"description\":{}", js(d))).unwrap_or_default();
    let json_ld = format!(
        "{{\"@context\":\"https://schema.org\",\"@graph\":[{{\"@type\":\"Blog\",\"name\":{},\"url\":{}{desc_ld},\"blogPost\":[{}]}},{{\"@type\":\"BreadcrumbList\",\"itemListElement\":[{{\"@type\":\"ListItem\",\"position\":1,\"name\":\"Home\",\"item\":{}}},{{\"@type\":\"ListItem\",\"position\":2,\"name\":{},\"item\":{}}}]}}]}}",
        js(&title),
        js(&format!("{origin}{path}")),
        posts_ld.join(","),
        js(&format!("{origin}/")),
        js(&title),
        js(&format!("{origin}{path}")),
    )
    .replace('<', "\\u003c");
    let intro = seo_description.clone().filter(|d| !d.is_empty());
    Ok(Ok(Loaded {
        seo: Seo { title: seo_title.unwrap_or_else(|| title.clone()), description: intro.clone(), canonical: path.clone(), json_ld },
        blog: Blog { title, intro, path, cards, tags, tag, page, pages },
    }))
}

// ---- the section ----

/// `breadcrumbsHtml`.
pub fn breadcrumbs(items: &[(&str, Option<&str>)]) -> String {
    let mut trail: Vec<(&str, Option<&str>)> = vec![("Home", Some("/"))];
    trail.extend_from_slice(items);
    let n = trail.len();
    let li: String = trail
        .iter()
        .enumerate()
        .map(|(i, (label, href))| {
            let last = i == n - 1;
            let sep = if i > 0 { "<span class=\"breadcrumbs__separator\" aria-hidden=\"true\"></span>" } else { "" };
            let body = match href.filter(|_| !last) {
                None => format!("<span class=\"breadcrumbs__current\"{}>{}</span>", if last { " aria-current=\"page\"" } else { "" }, esc(label)),
                Some(h) => format!("<a href=\"{}\" class=\"breadcrumbs__link\">{}</a>", esc(h), esc(label)),
            };
            format!("<li class=\"breadcrumbs__item\">{sep}{body}</li>")
        })
        .collect();
    format!("<nav class=\"breadcrumbs\" aria-label=\"Breadcrumb\"><ol class=\"breadcrumbs__list\">{li}</ol></nav>")
}

/// `paginationHtml`.
pub fn pagination(page: i64, pages: i64, href_for: &dyn Fn(i64) -> String) -> String {
    if pages <= 1 {
        return String::new();
    }
    let mut shown: Vec<i64> = [1, pages, page - 1, page, page + 1].into_iter().filter(|n| *n >= 1 && *n <= pages).collect();
    shown.sort();
    shown.dedup();
    let chevron = icon("chevron-down", 16);
    let mut list = String::new();
    for (i, n) in shown.iter().enumerate() {
        if i > 0 && n - shown[i - 1] > 1 {
            list.push_str("<li class=\"pagination__gap\" aria-hidden=\"true\">…</li>");
        }
        list.push_str(&format!(
            "<li><a class=\"pagination__page\" href=\"{}\"{}>{n}</a></li>",
            esc(&href_for(*n)),
            if *n == page { " aria-current=\"page\"" } else { "" }
        ));
    }
    let prev = if page > 1 { format!("<a class=\"pagination__step\" href=\"{}\" rel=\"prev\" aria-label=\"Previous page\">{chevron}</a>", esc(&href_for(page - 1))) } else { String::new() };
    let next = if page < pages { format!("<a class=\"pagination__step pagination__step--next\" href=\"{}\" rel=\"next\" aria-label=\"Next page\">{chevron}</a>", esc(&href_for(page + 1))) } else { String::new() };
    format!("<nav class=\"pagination\" aria-label=\"{}\">{prev}<ol class=\"pagination__pages\">{list}</ol>{next}</nav>", esc(&format!("Page {page} of {pages}")))
}

const PILL: &str = "rounded-[var(--radius-button)] border px-3 py-1.5 text-sm transition-colors";

fn tag_filter(path: &str, tags: &[String], active: Option<&str>) -> String {
    let link = |href: &str, on: bool, label: &str| {
        format!(
            "<a class=\"{PILL} {}\"{} href=\"{}\">{}</a>",
            if on { "border-ink! bg-ink! text-surface!" } else { "border-line text-muted! hover:text-ink!" },
            if on { " aria-current=\"page\"" } else { "" },
            esc(href),
            esc(label)
        )
    };
    let mut out = link(path, active.is_none(), "All posts");
    for t in tags {
        out.push_str(&link(&format!("{path}?tag={}", crate::liquid::filters::url::encode_uri_component(t)), active == Some(t.as_str()), t));
    }
    format!("<nav aria-label=\"Filter posts by tag\" class=\"flex flex-wrap gap-2\">{out}</nav>")
}

fn card(a: &Card, lazy: bool) -> Option<String> {
    let media = match &a.image_url {
        Some(u) if !u.is_empty() => picture::html(
            &picture::Image { url: u, variants: a.image_variants.as_ref(), thumbhash: None, width: None },
            &picture::Opts { alt: a.image_alt.as_deref().unwrap_or(""), class: Some("article-card__image"), fill: true, eager: !lazy, high: false, sizes: Some("(min-width: 48rem) 50vw, 100vw") },
        )?,
        _ => String::new(),
    };
    Some(format!(
        "<article class=\"article-card\" data-layout=\"grid\"><a href=\"{}\" class=\"article-card__link\"><div class=\"article-card__media\">{media}</div><div class=\"article-card__body\"><p class=\"article-card__meta text-caption\"><time dateTime=\"{}\">{}</time>{}</p><h3 class=\"article-card__title\">{}</h3>{}</div></a></article>",
        esc(&a.href),
        esc(&a.published_at),
        esc(&a.date_label),
        if a.author.is_empty() { String::new() } else { format!("<span> · {}</span>", esc(&a.author)) },
        esc(&a.title),
        if a.excerpt.is_empty() { String::new() } else { format!("<p class=\"article-card__excerpt\">{}</p>", esc(&a.excerpt)) },
    ))
}

/// `blogMainHtml`.
pub fn html(b: &Blog) -> Option<String> {
    let mut cards = String::new();
    for (i, c) in b.cards.iter().enumerate() {
        cards.push_str(&card(c, i > 2)?);
    }
    let list = if b.cards.is_empty() {
        let msg = match &b.tag {
            Some(t) => format!("No posts tagged {t} yet."),
            None => "No posts here yet.".into(),
        };
        format!("<p class=\"text-muted\">{}</p>", esc(&msg))
    } else {
        format!("<div class=\"blog-posts__items\" data-layout=\"grid\">{cards}</div>")
    };
    let href = |n: i64| {
        let mut qs = vec![];
        if let Some(t) = &b.tag {
            qs.push(form("tag", t));
        }
        if n > 1 {
            qs.push(form("page", &n.to_string()));
        }
        if qs.is_empty() {
            b.path.clone()
        } else {
            format!("{}?{}", b.path, qs.join("&"))
        }
    };
    Some(format!(
        "<section class=\"blog-page page-width\">{}<header class=\"blog-page__header\"><h1 class=\"section-title\">{}</h1>{}{}</header>{list}{}</section>",
        breadcrumbs(&[(&b.title, None)]),
        esc(&b.title),
        b.intro.as_ref().map(|i| format!("<p class=\"blog-page__intro\">{}</p>", esc(i))).unwrap_or_default(),
        if b.tags.is_empty() { String::new() } else { tag_filter(&b.path, &b.tags, b.tag.as_deref()) },
        pagination(b.page, b.pages, &href),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_and_excerpts_like_next() {
        let at = DateTime::parse_from_rfc3339("2026-12-25T20:00:00Z").unwrap().with_timezone(&Utc);
        assert_eq!(format_article_date(at, "Asia/Kolkata"), "26 Dec 2026");
        assert_eq!(format_article_date(at, "Nowhere/Else"), "25 Dec 2026");
        let sep = DateTime::parse_from_rfc3339("2026-09-05T10:00:00Z").unwrap().with_timezone(&Utc);
        assert_eq!(format_article_date(sep, "Asia/Kolkata"), "5 Sept 2026");
        assert_eq!(iso(at), "2026-12-25T20:00:00.000Z");
        assert_eq!(article_excerpt(Some("<p>Hi <b>there</b></p>"), &Json::Null), "Hi there");
        let e = article_excerpt(None, &Json::String("word ".repeat(50)));
        assert!(e.ends_with("word…") && e.encode_utf16().count() <= 161, "{e}");
    }

    #[test]
    fn pagination_gaps() {
        let p = pagination(5, 9, &|n| format!("/b?page={n}"));
        assert!(p.contains('…') && p.contains("aria-current=\"page\">5<"));
        assert_eq!(pagination(1, 1, &|_| String::new()), "");
    }
}
