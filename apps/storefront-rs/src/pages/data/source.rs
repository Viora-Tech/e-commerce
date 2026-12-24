//! The store reads behind a page (`storeLiquidData` in core theme-import/data.ts and what it
//! calls): the shop, menus, pages, blogs, Files images, extra fields and content entries, and
//! the cart. Products, collections and listings live in products.rs and listing.rs.
use super::db::Tx;
use super::model::*;
use super::pricing::{presentment_cents, MarketPricing};
use super::AnyErr;
use crate::rich::rich_text_html;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const POLICY_TYPES: [&str; 5] =
    ["refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information"];

/// The shop and its published policies (`storeLiquidData`'s `shop`).
pub async fn shop(tx: &Tx<'_>, host: &str, origin: &str, currency: &str) -> Result<ShopData, AnyErr> {
    let rows = tx
        .query(
            "select name, contact_email, contact_phone, preferences #>> '{seo,description}' from store where id = $1",
            &[&tx.store],
        )
        .await?;
    let r = rows.first();
    let handles: Vec<String> = POLICY_TYPES.iter().map(|s| s.to_string()).collect();
    let pol = tx
        .query(
            "select handle, title from page where store_id = $1 and handle = any($2) and published_at is not null",
            &[&tx.store, &handles],
        )
        .await?;
    let policies = POLICY_TYPES
        .iter()
        .filter_map(|t| {
            pol.iter().find(|r| r.get::<_, String>(0) == *t).map(|r| PolicyData {
                kind: t.to_string(),
                title: r.get(1),
                url: format!("/policies/{t}"),
            })
        })
        .collect();
    Ok(ShopData {
        name: r.map(|r| r.get::<_, String>(0)).unwrap_or_default(),
        email: r.and_then(|r| r.get::<_, Option<String>>(1)).unwrap_or_default(),
        phone: r.and_then(|r| r.get::<_, Option<String>>(2)).unwrap_or_default(),
        domain: host.into(),
        url: origin.into(),
        currency: currency.into(),
        description: r.and_then(|r| r.get::<_, Option<String>>(3)).unwrap_or_default(),
        policies,
    })
}

/// The store's money format (`store.money_format`).
pub async fn money_format(tx: &Tx<'_>) -> Result<Option<String>, AnyErr> {
    Ok(tx.query("select money_format from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0)))
}

// ---- menus: navigation/resolve.ts toNavLinks + data.ts toLinks ----

fn is_script_url(v: &str) -> bool {
    let bare: String = v.chars().filter(|c| (*c as u32) > 0x20).collect::<String>().to_lowercase();
    bare.starts_with("javascript:") || bare.starts_with("data:") || bare.starts_with("vbscript:")
}

/// `itemPath`.
fn item_path(kind: &str, value: Option<&str>) -> Option<String> {
    match kind {
        "home" => return Some("/".into()),
        "search" => return Some("/search".into()),
        "collections" => return Some("/collections".into()),
        _ => {}
    }
    let v = value.map(|v| v.trim()).filter(|v| !v.is_empty())?;
    let prefix = match kind {
        "url" => return if is_script_url(v) { None } else { Some(v.to_string()) },
        "product" => "/products/",
        "collection" => "/collections/",
        "page" => "/pages/",
        "blog" | "article" => "/blogs/",
        "policy" => "/policies/",
        _ => "undefined",
    };
    Some(format!("{prefix}{v}"))
}

fn link_kind(href: &str) -> &'static str {
    if href.starts_with("/collections/") {
        "collection_link"
    } else if href.starts_with("/products/") {
        "product_link"
    } else if href.starts_with("/pages/") {
        "page_link"
    } else if href == "/" {
        "frontpage_link"
    } else {
        "http_link"
    }
}

fn to_links(items: &Value) -> Vec<LinkData> {
    let mut out = vec![];
    for item in items.as_array().map(|a| a.as_slice()).unwrap_or(&[]) {
        let kind = item.get("type").and_then(Value::as_str).unwrap_or("");
        let Some(href) = item_path(kind, item.get("value").and_then(Value::as_str)) else { continue };
        let children = item.get("children").map(to_links).unwrap_or_default();
        out.push(LinkData {
            title: item.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
            kind: link_kind(&href).into(),
            url: href,
            links: children,
        });
    }
    out
}

pub async fn menus(tx: &Tx<'_>, handles: &[String]) -> Result<HashMap<String, MenuData>, AnyErr> {
    let rows = tx
        .query("select handle, title, items from navigation_menu where handle = any($1)", &[&handles])
        .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let handle: String = r.get(0);
            let items: Value = r.get::<_, Option<Value>>(2).unwrap_or(Value::Null);
            (handle.clone(), MenuData { handle, title: r.get(1), links: to_links(&items) })
        })
        .collect())
}

pub async fn pages(tx: &Tx<'_>, handles: &[String]) -> Result<HashMap<String, PageData>, AnyErr> {
    let rows = tx
        .query(
            "select id, handle, title, body from page where handle = any($1) and published_at is not null",
            &[&handles],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let handle: String = r.get(1);
            (
                handle.clone(),
                PageData { id: r.get(0), handle, title: r.get(2), content_html: rich_text_html(r.get::<_, Option<Value>>(3).as_ref()) },
            )
        })
        .collect())
}

// ---- blogs ----

fn html_to_text(html: &str) -> String {
    use regex::Regex;
    use std::sync::OnceLock;
    static RE: OnceLock<[Regex; 4]> = OnceLock::new();
    let [script, block, tag, ent] = RE.get_or_init(|| {
        [
            Regex::new(r"(?is)<(script|style)[^>]*>.*?</(script|style)>").unwrap(),
            Regex::new(r"(?i)</?(p|div|h[1-6]|li|blockquote|br)\b[^>]*>").unwrap(),
            Regex::new(r"<[^>]+>").unwrap(),
            Regex::new(r"(?i)&(#\d+|#x[\da-f]+|[a-z]+);").unwrap(),
        ]
    });
    let s = script.replace_all(html, "");
    let s = block.replace_all(&s, "\n");
    let s = tag.replace_all(&s, "");
    let s = ent.replace_all(&s, |c: &regex::Captures| {
        let code = &c[1];
        if !code.starts_with('#') {
            return match code.to_lowercase().as_str() {
                "amp" => "&".into(),
                "lt" => "<".into(),
                "gt" => ">".into(),
                "quot" => "\"".into(),
                "apos" => "'".into(),
                "nbsp" => "\u{a0}".into(),
                _ => c[0].to_string(),
            };
        }
        let n = if code[1..].starts_with(['x', 'X']) { u32::from_str_radix(&code[2..], 16).ok() } else { code[1..].parse().ok() };
        n.and_then(char::from_u32).map(String::from).unwrap_or_else(|| c[0].to_string())
    });
    s.split('\n').map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n")
}

/// `excerptHtml` via `excerptText` / `plainLine` for a text excerpt.
fn excerpt_html(excerpt: Option<&str>) -> String {
    let Some(e) = excerpt.filter(|e| !e.is_empty()) else { return String::new() };
    let t = e.trim();
    let text = if !t.starts_with('{') && regex::Regex::new(r"(?i)<[a-z!/]").unwrap().is_match(t) { html_to_text(t) } else { t.to_string() };
    let text = if regex::Regex::new(r"(?i)</?[a-z][a-z0-9]*\b[^>]*>").unwrap().is_match(&text) { html_to_text(&text) } else { text };
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return String::new();
    }
    format!("<p>{}</p>", text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;"))
}

pub async fn blogs(tx: &Tx<'_>, handles: &[String]) -> Result<HashMap<String, BlogData>, AnyErr> {
    let mut out = HashMap::new();
    for h in handles {
        let rows = tx.query("select id, handle, title from blog where handle = $1", &[h]).await?;
        let Some(b) = rows.first() else { continue };
        let id: Uuid = b.get(0);
        let handle: String = b.get(1);
        let posts = tx
            .query(
                "select a.id, a.handle, a.title, a.author, a.excerpt, a.body, a.tags, a.published_at, m.url, m.variants, a.image_alt \
                 from article a left join media m on m.id = a.image_media_id \
                 where a.blog_id = $1 and a.status = 'published' order by a.published_at desc limit 50",
                &[&id],
            )
            .await?;
        let articles = posts
            .iter()
            .map(|a| {
                let ah: String = a.get(1);
                let title: String = a.get(2);
                let url: Option<String> = a.get(8);
                ArticleData {
                    id: a.get(0),
                    url: format!("/blogs/{handle}/{ah}"),
                    handle: ah,
                    author: a.get::<_, Option<String>>(3).unwrap_or_default(),
                    excerpt_html: excerpt_html(a.get::<_, Option<String>>(4).as_deref()),
                    content_html: rich_text_html(a.get::<_, Option<Value>>(5).as_ref()),
                    image: url.filter(|u| !u.is_empty()).map(|url| ImageData {
                        url,
                        alt: Some(a.get::<_, Option<String>>(10).unwrap_or_else(|| title.clone())),
                        width: None,
                        height: None,
                        id: None,
                        variants: a.get(9),
                    }),
                    title,
                    tags: a.get::<_, Option<Vec<String>>>(6).unwrap_or_default(),
                    published_at: a.get(7),
                }
            })
            .collect();
        out.insert(
            h.clone(),
            BlogData { id, url: format!("/blogs/{handle}"), handle, title: b.get(2), articles },
        );
    }
    Ok(out)
}

/// Files-library images by URL (`loadImages`, at most 200 per call).
pub async fn images(tx: &Tx<'_>, urls: &[String]) -> Result<HashMap<String, ImageData>, AnyErr> {
    let mut seen = HashSet::new();
    let wanted: Vec<String> = urls.iter().filter(|u| seen.insert((*u).clone())).take(200).cloned().collect();
    if wanted.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = tx.query("select url, width, height, variants from media where url = any($1)", &[&wanted]).await?;
    Ok(rows
        .iter()
        .map(|r| {
            let url: String = r.get(0);
            (
                url.clone(),
                ImageData {
                    url,
                    alt: None,
                    width: r.get::<_, Option<i32>>(1).map(i64::from),
                    height: r.get::<_, Option<i32>>(2).map(i64::from),
                    id: None,
                    variants: r.get(3),
                },
            )
        })
        .collect())
}

// ---- cart: getCart (read only: no repricing) + toLiquidCart ----

/// The cart in the cookie, priced in the page's market (read only: see the query).
pub async fn cart(tx: &Tx<'_>, cart_id: Option<Uuid>, pricing: Option<&MarketPricing>) -> Result<CartData, AnyErr> {
    let Some(cid) = cart_id else { return Ok(CartData::default()) };
    if tx.query("select 1 from cart where id = $1", &[&cid]).await?.is_empty() {
        return Ok(CartData::default());
    }
    let rows = tx
        .query(
            // An open cart shows today's price (`repriceCartLines`, which Next writes back): a plain
            // line reads the variant's price. Pre-order campaign and deal lines keep the stored
            // price here (their live terms are not ported). Lines in a fixed order (Next's query
            // has none).
            "select l.variant_id, l.quantity, \
               case when c.status = 'open' and l.preorder_campaign_id is null and p.preorder_campaign_id is null \
                 and l.deal_extra is null and v.price_paise is not null then v.price_paise else l.unit_price_paise end, \
               p.id, p.handle, p.title, v.title, m.url, m.variants \
             from cart_line l inner join cart c on c.id = l.cart_id inner join variant v on v.id = l.variant_id \
             inner join product p on p.id = v.product_id \
             left join media m on m.id = v.media_id where l.cart_id = $1 order by l.id",
            &[&cid],
        )
        .await?;
    let missing: Vec<Uuid> = rows.iter().filter(|r| r.get::<_, Option<String>>(7).is_none()).map(|r| r.get(3)).collect();
    let mut first: HashMap<Uuid, (String, Option<Value>)> = HashMap::new();
    if !missing.is_empty() {
        for r in tx
            .query(
                "select pm.product_id, m.url, m.variants from product_media pm inner join media m on m.id = pm.media_id \
                 where pm.product_id = any($1) order by pm.position asc",
                &[&missing],
            )
            .await?
        {
            first.entry(r.get(0)).or_insert((r.get(1), r.get(2)));
        }
    }
    struct Line {
        variant: Uuid,
        quantity: i64,
        unit: i64,
        line: i64,
        handle: String,
        title: String,
        variant_title: String,
        image: Option<(String, Option<Value>)>,
    }
    let lines: Vec<Line> = rows
        .iter()
        .map(|r| {
            let q: i32 = r.get(1);
            let unit: i32 = r.get(2);
            let own: Option<String> = r.get(7);
            let image = match own {
                Some(u) => Some((u, r.get(8))),
                None => first.get(&r.get::<_, Uuid>(3)).cloned(),
            };
            Line {
                variant: r.get(0),
                quantity: q as i64,
                unit: unit as i64,
                line: q as i64 * unit as i64,
                handle: r.get(4),
                title: r.get(5),
                variant_title: r.get(6),
                image,
            }
        })
        .collect();
    let item_count = lines.iter().map(|l| l.quantity).sum();
    let subtotal: i64 = lines.iter().map(|l| l.line).sum();
    let fixed = |l: &Line| pricing.is_some_and(|p| p.fixed_minor.contains_key(&l.variant));
    let line_price = |l: &Line| {
        if fixed(l) {
            presentment_cents(l.unit, pricing, Some(l.variant)) * l.quantity
        } else {
            presentment_cents(l.line, pricing, None)
        }
    };
    let total_price = if lines.iter().any(fixed) {
        lines.iter().map(line_price).sum()
    } else {
        presentment_cents(subtotal, pricing, None)
    };
    Ok(CartData {
        item_count,
        total_price,
        items: lines
            .iter()
            .map(|l| CartItem {
                variant_id: l.variant,
                quantity: l.quantity,
                title: l.title.clone(),
                price: presentment_cents(l.unit, pricing, Some(l.variant)),
                line_price: line_price(l),
                variant_title: l.variant_title.clone(),
                image: l.image.clone().filter(|(u, _)| !u.is_empty()).map(|(url, variants)| ImageData {
                    url,
                    alt: Some(l.title.clone()),
                    width: None,
                    height: None,
                    id: None,
                    variants,
                }),
                url: format!("/products/{}", l.handle),
            })
            .collect(),
    })
}

// ---- extra fields and content entries: custom-data.ts ----

const REF_KINDS: [(&str, &str); 7] = [
    ("file", "file"),
    ("product_reference", "product"),
    ("collection_reference", "collection"),
    ("page_reference", "page"),
    ("article_reference", "article"),
    ("variant_reference", "variant"),
    ("metaobject_reference", "metaobject"),
];

fn ref_kind(t: &str) -> Option<&'static str> {
    REF_KINDS.iter().find(|(k, _)| *k == t).map(|(_, v)| *v)
}

struct Shape {
    key: String,
    kind: String,
    list: bool,
    validations: Value,
}

fn shapes_of(v: &Value) -> Vec<Shape> {
    v.as_array()
        .map(|a| {
            a.iter()
                .map(|s| Shape {
                    key: s.get("key").and_then(Value::as_str).unwrap_or("").into(),
                    kind: s.get("type").and_then(Value::as_str).unwrap_or("").into(),
                    list: s.get("list").and_then(Value::as_bool).unwrap_or(false),
                    validations: s.get("validations").cloned().unwrap_or(Value::Null),
                })
                .collect()
        })
        .unwrap_or_default()
}

fn row_file_keys(s: &Shape) -> Vec<String> {
    s.validations
        .get("subfields")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter(|x| x.get("type").and_then(Value::as_str) == Some("file"))
                .filter_map(|x| x.get("key").and_then(Value::as_str).map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

struct Entry {
    id: Uuid,
    handle: String,
    kind: String,
    fields: Value,
    shapes: Vec<Shape>,
}

/// The `Resolver` of custom-data.ts: gathers the records field values point at, loads them in
/// a few batches, and swaps each id for a reference (`LiquidFieldRef` as JSON).
struct Resolver<'t, 'a> {
    tx: &'t Tx<'a>,
    want: HashMap<&'static str, Vec<String>>,
    tried: HashSet<String>,
    found: HashMap<String, Value>,
    entries: Vec<Entry>,
}

impl<'t, 'a> Resolver<'t, 'a> {
    fn new(tx: &'t Tx<'a>) -> Self {
        Resolver { tx, want: HashMap::new(), tried: HashSet::new(), found: HashMap::new(), entries: vec![] }
    }
    fn ask(&mut self, kind: &'static str, id: &str) {
        if !self.tried.contains(&format!("{kind}:{id}")) {
            let w = self.want.entry(kind).or_default();
            if !w.iter().any(|x| x == id) {
                w.push(id.to_string());
            }
        }
    }
    fn gather(&mut self, s: &Shape, value: &Value) {
        if s.kind == "group" {
            let keys = row_file_keys(s);
            for row in value.as_array().map(|a| a.as_slice()).unwrap_or(&[]) {
                for k in &keys {
                    if let Some(id) = row.get(k).and_then(Value::as_str) {
                        self.ask("file", id);
                    }
                }
            }
            return;
        }
        let Some(kind) = ref_kind(&s.kind) else { return };
        let items: Vec<&Value> = match value.as_array() {
            Some(a) => a.iter().collect(),
            None => vec![value],
        };
        for v in items {
            if let Some(id) = v.as_str() {
                self.ask(kind, id);
            }
        }
    }
    fn add_entries(&mut self, rows: Vec<Entry>) {
        for e in rows {
            self.tried.insert(format!("metaobject:{}", e.id));
            self.found.insert(format!("metaobject:{}", e.id), json!({"kind": "metaobject", "id": e.id.to_string()}));
            let shapes = std::mem::take(&mut Vec::<Shape>::new());
            let _ = shapes;
            for s in &e.shapes {
                let v = e.fields.get(&s.key).cloned().unwrap_or(Value::Null);
                // gather needs &mut self; collect first
                let mut tmp = Resolver { tx: self.tx, want: HashMap::new(), tried: HashSet::new(), found: HashMap::new(), entries: vec![] };
                tmp.gather(s, &v);
                for (k, ids) in tmp.want {
                    for id in ids {
                        self.ask(k, &id);
                    }
                }
            }
            if let Some(i) = self.entries.iter().position(|x| x.id == e.id) {
                self.entries[i] = e;
            } else {
                self.entries.push(e);
            }
        }
    }
    fn take(&mut self, kind: &'static str) -> Vec<String> {
        let ids = self.want.remove(kind).unwrap_or_default();
        for id in &ids {
            self.tried.insert(format!("{kind}:{id}"));
        }
        ids
    }
    fn uuids(ids: &[String]) -> Vec<Uuid> {
        ids.iter().filter_map(|i| Uuid::parse_str(i).ok()).collect()
    }
    async fn load(&mut self) -> Result<(), AnyErr> {
        for _ in 0..3 {
            let ids = self.take("metaobject");
            if ids.is_empty() {
                break;
            }
            let rows = load_entries(self.tx, Some(&Self::uuids(&ids)), None).await?;
            self.add_entries(rows);
        }
        let tx = self.tx;
        let files = Self::uuids(&self.take("file"));
        if !files.is_empty() {
            for r in tx.query("select id, url, alt, width, height, content_type from media where id = any($1)", &[&files]).await? {
                let id: Uuid = r.get(0);
                self.found.insert(
                    format!("file:{id}"),
                    json!({"kind": "file", "id": id.to_string(), "file": {
                        "id": id.to_string(), "url": r.get::<_, String>(1), "alt": r.get::<_, Option<String>>(2),
                        "width": r.get::<_, Option<i32>>(3), "height": r.get::<_, Option<i32>>(4),
                        "contentType": r.get::<_, Option<String>>(5)}}),
                );
            }
        }
        let simple: [(&'static str, &str); 3] = [
            ("product", "select id, handle from product where id = any($1) and status = 'active'"),
            ("collection", "select id, handle from collection where id = any($1) and status = 'active'"),
            ("page", "select id, handle from page where id = any($1) and published_at is not null"),
        ];
        for (kind, sql) in simple {
            let ids = Self::uuids(&self.take(kind));
            if ids.is_empty() {
                continue;
            }
            for r in tx.query(sql, &[&ids]).await? {
                let id: Uuid = r.get(0);
                self.found.insert(format!("{kind}:{id}"), json!({"kind": kind, "id": id.to_string(), "handle": r.get::<_, String>(1)}));
            }
        }
        let ids = Self::uuids(&self.take("article"));
        if !ids.is_empty() {
            for r in tx
                .query(
                    "select a.id, a.handle, b.handle from article a inner join blog b on b.id = a.blog_id \
                     where a.id = any($1) and a.status <> 'draft' and a.published_at is not null and a.published_at <= now()",
                    &[&ids],
                )
                .await?
            {
                let id: Uuid = r.get(0);
                self.found.insert(
                    format!("article:{id}"),
                    json!({"kind": "article", "id": id.to_string(), "handle": r.get::<_, String>(1), "blogHandle": r.get::<_, String>(2)}),
                );
            }
        }
        let ids = Self::uuids(&self.take("variant"));
        if !ids.is_empty() {
            for r in tx
                .query(
                    "select v.id, p.handle from variant v inner join product p on p.id = v.product_id \
                     where v.id = any($1) and v.archived_at is null and v.hidden_on_store = false and p.status = 'active'",
                    &[&ids],
                )
                .await?
            {
                let id: Uuid = r.get(0);
                self.found.insert(
                    format!("variant:{id}"),
                    json!({"kind": "variant", "id": id.to_string(), "productHandle": r.get::<_, String>(1)}),
                );
            }
        }
        Ok(())
    }
    fn reference(&self, kind: &str, id: &Value) -> Value {
        let Some(id) = id.as_str() else { return Value::Null };
        if let Some(f) = self.found.get(&format!("{kind}:{id}")) {
            return f.clone();
        }
        if kind == "metaobject" && !self.tried.contains(&format!("{kind}:{id}")) {
            return json!({"kind": "metaobject", "id": id});
        }
        Value::Null
    }
    fn convert(&self, s: &Shape, value: &Value) -> Value {
        if s.kind == "group" {
            let keys = row_file_keys(s);
            return Value::Array(
                value
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter(|r| r.is_object())
                            .map(|row| {
                                let mut out = row.as_object().cloned().unwrap_or_default();
                                for k in &keys {
                                    if let Some(v) = out.get(k).cloned() {
                                        out.insert(k.clone(), self.reference("file", &v));
                                    }
                                }
                                Value::Object(out)
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
            );
        }
        if s.kind == "rich_text" {
            let html = rich_text_html(Some(value));
            return if html.is_empty() { Value::Null } else { Value::String(html) };
        }
        if let Some(kind) = ref_kind(&s.kind) {
            return match value.as_array() {
                Some(a) => Value::Array(a.iter().map(|v| self.reference(kind, v)).filter(|v| !v.is_null()).collect()),
                None => self.reference(kind, value),
            };
        }
        value.clone()
    }
    fn field(&self, s: &Shape, value: Option<&Value>) -> Option<FieldData> {
        let converted = match value {
            None => Value::Null,
            Some(v) => self.convert(s, v),
        };
        let empty = match &converted {
            Value::Null => true,
            Value::String(x) => x.is_empty(),
            Value::Array(a) => a.is_empty(),
            _ => false,
        };
        if empty {
            return None;
        }
        Some(FieldData {
            key: s.key.clone(),
            kind: s.kind.clone(),
            list: s.list,
            measure: s.validations.get("measure").and_then(Value::as_str).map(String::from),
            value: converted,
        })
    }
    fn entry_list(&self) -> Vec<MetaobjectData> {
        self.entries
            .iter()
            .map(|e| MetaobjectData {
                id: e.id,
                handle: e.handle.clone(),
                kind: e.kind.clone(),
                fields: e.shapes.iter().filter_map(|s| self.field(s, e.fields.get(&s.key))).collect(),
            })
            .collect()
    }
}

async fn load_entries(tx: &Tx<'_>, ids: Option<&[Uuid]>, kind: Option<&str>) -> Result<Vec<Entry>, AnyErr> {
    let base = "select m.id, m.handle, m.fields, d.type, d.fields from metaobject m \
                inner join metaobject_definition d on d.id = m.definition_id \
                where m.status = 'active' and d.storefront_access = true and ";
    let rows = match (ids, kind) {
        (Some(ids), _) => {
            let ids = ids.to_vec();
            let n = ids.len() as i64;
            tx.query(&format!("{base} m.id = any($1) order by m.created_at asc, m.id asc limit $2"), &[&ids, &n]).await?
        }
        (None, Some(k)) => tx.query(&format!("{base} d.type = $1 order by m.created_at asc, m.id asc limit 250"), &[&k]).await?,
        _ => vec![],
    };
    Ok(rows
        .iter()
        .map(|r| Entry {
            id: r.get(0),
            handle: r.get(1),
            fields: r.get::<_, Option<Value>>(2).unwrap_or(Value::Null),
            kind: r.get(3),
            shapes: shapes_of(&r.get::<_, Option<Value>>(4).unwrap_or(Value::Null)),
        })
        .collect())
}

/// What one custom-data load returns (`LiquidCustomData`).
pub struct CustomData {
    pub metafields: HashMap<Uuid, Vec<MetafieldData>>,
    pub entries: Vec<MetaobjectData>,
}

/// `loadMetafields`.
pub async fn metafields(tx: &Tx<'_>, owner: &str, ids: &[Uuid]) -> Result<CustomData, AnyErr> {
    if ids.is_empty() {
        return Ok(CustomData { metafields: HashMap::new(), entries: vec![] });
    }
    let owner_s = owner.to_string();
    let ids_v = ids.to_vec();
    let rows = tx
        .query(
            "select m.owner_id, d.namespace, d.key, d.type, d.list, d.validations, m.value from metafield m \
             inner join metafield_definition d on d.id = m.definition_id \
             where m.owner_type = $1 and m.owner_id = any($2) and d.storefront_access = true order by d.position asc",
            &[&owner_s, &ids_v],
        )
        .await?;
    let mut res = Resolver::new(tx);
    let shaped: Vec<(Uuid, String, Shape, Value)> = rows
        .iter()
        .map(|r| {
            (
                r.get(0),
                r.get(1),
                Shape {
                    key: r.get(2),
                    kind: r.get(3),
                    list: r.get(4),
                    validations: r.get::<_, Option<Value>>(5).unwrap_or(Value::Null),
                },
                r.get::<_, Option<Value>>(6).unwrap_or(Value::Null),
            )
        })
        .collect();
    for (_, _, s, v) in &shaped {
        res.gather(s, v);
    }
    res.load().await?;
    let mut out: HashMap<Uuid, Vec<MetafieldData>> = HashMap::new();
    for (owner_id, ns, s, v) in &shaped {
        if let Some(field) = res.field(s, Some(v)) {
            out.entry(*owner_id).or_default().push(MetafieldData { namespace: ns.clone(), field });
        }
    }
    Ok(CustomData { metafields: out, entries: res.entry_list() })
}

/// `loadMetaobjectsOfType` / `loadMetaobjects`.
pub async fn metaobjects(tx: &Tx<'_>, ids: Option<&[Uuid]>, kind: Option<&str>) -> Result<CustomData, AnyErr> {
    if ids.is_some_and(|i| i.is_empty()) {
        return Ok(CustomData { metafields: HashMap::new(), entries: vec![] });
    }
    let mut res = Resolver::new(tx);
    let rows = load_entries(tx, ids, kind).await?;
    res.add_entries(rows);
    res.load().await?;
    Ok(CustomData { metafields: HashMap::new(), entries: res.entry_list() })
}

/// Objects without keys print as `{}`; a helper for the drops.
pub fn empty() -> Value {
    Value::Object(Map::new())
}
