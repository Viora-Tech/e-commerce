//! /feeds/products.xml and /feeds/products.csv, byte-for-byte like the Next.js storefront:
//! app/-s/[storeId]/feeds/*, lib/product-feed/respond.ts (switch, password page, rate limit,
//! headers) and lib/product-feed/shape.ts (rows, Google Merchant RSS, CSV); data/product-feed.ts.
mod load;
pub(crate) mod ratelimit;

use crate::llms::js::{feeds_products, js_trim, password_enabled};
use crate::seo::SET_STORE;
use crate::{text, AnyErr, AppState};
use axum::{http::StatusCode, response::Response};
use load::FeedProduct;
use serde_json::Value;
use uuid::Uuid;

const CURRENCY: &str = "INR";
const MAX_ROWS: usize = 20_000;
const CACHE_CONTROL: &str = "public, max-age=900, s-maxage=900, stale-while-revalidate=3600";
const DESCRIPTION: &str = "Products from";
const TOO_MANY: &str = "Too many requests. Please slow down.";
const NOT_FOUND: &str = "Not found";
const NO_OPTIONS: &str = "Default Title";

#[derive(Clone, Copy, PartialEq)]
enum Format {
    Xml,
    Csv,
}

struct Row {
    id: String,
    group_id: String,
    name: String,
    price: String,
    compare_price: Option<String>,
    in_stock: bool,
    link: String,
    image: Option<String>,
    brand: String,
    sku: String,
}

/// numericId as `String(numericId(uuid))`: the v7 UUID as a whole number, else the UUID.
fn numeric_id(id: &Uuid) -> String {
    let s = id.to_string();
    if &s[14..15] != "7" {
        return s;
    }
    let ms = i64::from_str_radix(&format!("{}{}", &s[0..8], &s[9..13]), 16).unwrap() - 1_577_836_800_000;
    if ms < 0 {
        return s;
    }
    (ms * 4096 + i64::from_str_radix(&s[15..18], 16).unwrap()).to_string()
}

/// shopify-json/shape.ts rupees: 89900 → "899.00".
fn rupees(paise: i64) -> String {
    let sign = if paise < 0 { "-" } else { "" };
    let a = paise.unsigned_abs();
    format!("{sign}{}.{:02}", a / 100, a % 100)
}

/// JS encodeURIComponent.
fn encode_uri_component(s: &str) -> String {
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

/// A store URL for a path, or an absolute URL as it is.
fn absolute(origin: &str, url: &str) -> String {
    let l = url.get(..8).unwrap_or(url).to_ascii_lowercase();
    if l.starts_with("http://") || l.starts_with("https://") {
        url.to_string()
    } else {
        format!("{origin}{}{url}", if url.starts_with('/') { "" } else { "/" })
    }
}

/// feedRows: every published variant as a row, in the products' order, up to MAX_ROWS.
fn feed_rows(products: &[FeedProduct], origin: &str, store_name: &str) -> Vec<Row> {
    let mut rows = Vec::new();
    for p in products {
        let several = p.variants.len() > 1;
        let product_link = format!("{origin}/products/{}", encode_uri_component(&p.handle));
        for v in &p.variants {
            if rows.len() >= MAX_ROWS {
                return rows;
            }
            let variant_id = numeric_id(&v.id);
            let named = several && !v.title.is_empty() && v.title != NO_OPTIONS;
            let image = v.image_url.clone().or_else(|| p.first_image.clone()).filter(|u| !u.is_empty());
            // compareAtPrice: null without a price, else the MRP when above the price.
            let compare = match v.mrp {
                Some(m) if v.priced && m > v.price => Some(rupees(m)),
                _ => None,
            };
            let vendor = js_trim(&p.vendor);
            rows.push(Row {
                id: variant_id.clone(),
                group_id: numeric_id(&p.id),
                name: if named { format!("{} - {}", p.title, v.title) } else { p.title.clone() },
                price: rupees(v.price),
                compare_price: compare,
                in_stock: v.available,
                link: if several { format!("{product_link}?variant={variant_id}") } else { product_link.clone() },
                image: image.map(|i| absolute(origin, &i)),
                brand: if vendor.is_empty() { store_name.to_string() } else { vendor.to_string() },
                sku: v.sku.clone().unwrap_or_default(),
            });
        }
    }
    rows
}

/// xmlText: characters XML 1.0 forbids dropped, then the five escapes.
fn xml_text(value: &str, out: &mut String) {
    for c in value.chars() {
        match c {
            '\u{0}'..='\u{8}' | '\u{B}' | '\u{C}' | '\u{E}'..='\u{1F}' | '\u{FFFE}' | '\u{FFFF}' => {}
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
}

fn tag(name: &str, value: &str, out: &mut String) {
    out.push('<');
    out.push_str(name);
    out.push('>');
    xml_text(value, out);
    out.push_str("</");
    out.push_str(name);
    out.push('>');
}

/// feedXml: Google Merchant Center RSS 2.0.
fn feed_xml(rows: &[Row], title: &str, link: &str, description: &str) -> String {
    let mut out = String::with_capacity(256 + rows.len() * 512);
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    out.push_str("<rss version=\"2.0\" xmlns:g=\"http://base.google.com/ns/1.0\">\n");
    out.push_str("<channel>\n");
    tag("title", title, &mut out);
    out.push('\n');
    tag("link", link, &mut out);
    out.push('\n');
    tag("description", description, &mut out);
    out.push('\n');
    for r in rows {
        out.push_str("<item>");
        tag("g:id", &r.id, &mut out);
        tag("g:item_group_id", &r.group_id, &mut out);
        tag("title", &r.name, &mut out);
        tag("link", &r.link, &mut out);
        if let Some(i) = &r.image {
            tag("g:image_link", i, &mut out);
        }
        tag("g:price", &format!("{} {CURRENCY}", r.compare_price.as_ref().unwrap_or(&r.price)), &mut out);
        if r.compare_price.is_some() {
            tag("g:sale_price", &format!("{} {CURRENCY}", r.price), &mut out);
        }
        tag("g:availability", if r.in_stock { "in_stock" } else { "out_of_stock" }, &mut out);
        tag("g:brand", &r.brand, &mut out);
        if !r.sku.is_empty() {
            tag("g:mpn", &r.sku, &mut out);
        }
        tag("g:condition", "new", &mut out);
        out.push_str("</item>\n");
    }
    out.push_str("</channel>\n</rss>\n");
    out
}

/// csvCell (RFC 4180, with a `'` before a text cell a spreadsheet would run as a formula).
fn csv_cell(value: &str, text: bool, out: &mut String) {
    let guard = text && value.starts_with(['=', '+', '-', '@', '\t', '\r']);
    let safe = if guard { format!("'{value}") } else { value.to_string() };
    if safe.contains(['"', ',', '\r', '\n']) {
        out.push('"');
        out.push_str(&safe.replace('"', "\"\""));
        out.push('"');
    } else {
        out.push_str(&safe);
    }
}

fn feed_csv(rows: &[Row]) -> String {
    let mut out = String::with_capacity(128 + rows.len() * 256);
    out.push_str("id,title,price,compare_at_price,availability,link,image_link,brand,sku\r\n");
    for r in rows {
        csv_cell(&r.id, false, &mut out);
        out.push(',');
        csv_cell(&r.name, true, &mut out);
        out.push(',');
        csv_cell(&r.price, false, &mut out);
        out.push(',');
        csv_cell(r.compare_price.as_deref().unwrap_or(""), false, &mut out);
        out.push(',');
        csv_cell(if r.in_stock { "in_stock" } else { "out_of_stock" }, false, &mut out);
        out.push(',');
        csv_cell(&r.link, false, &mut out);
        out.push(',');
        csv_cell(r.image.as_deref().unwrap_or(""), false, &mut out);
        out.push(',');
        csv_cell(&r.brand, true, &mut out);
        out.push(',');
        csv_cell(&r.sku, true, &mut out);
        out.push_str("\r\n");
    }
    out
}

/// storefrontLock's `productFeed` and `enabled` (password page), straight from preferences.
async fn feed_switches(st: &AppState, store: Uuid) -> Result<(bool, bool), AnyErr> {
    let c = st.pool.get().await?;
    let set = c.prepare_cached(SET_STORE).await?;
    let q = c.prepare_cached("select preferences from store where id = $1").await?;
    let sid = store.to_string();
    let cat = crate::market::catalog_setting();
    let p1: &[&(dyn tokio_postgres::types::ToSql + Sync)] = &[&sid, &cat];
    let p2: &[&(dyn tokio_postgres::types::ToSql + Sync)] = &[&store];
    let rows = match tokio::try_join!(c.batch_execute("begin"), c.query(&set, p1), c.query(&q, p2)) {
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
    Ok((feeds_products(prefs.as_ref()), password_enabled(prefs.as_ref())))
}

async fn answer(st: &AppState, store: Uuid, origin: &str, format: Format) -> Result<Response, AnyErr> {
    let (on, locked) = feed_switches(st, store).await?;
    if !on || locked {
        let mut r = text(StatusCode::NOT_FOUND, "text/plain; charset=utf-8", NOT_FOUND.into());
        r.headers_mut().insert("cache-control", "no-store".parse().unwrap());
        return Ok(r);
    }
    let verdict = ratelimit::product_feed(ratelimit::client_ip(None)).await?;
    if !verdict.ok {
        let mut r = text(StatusCode::TOO_MANY_REQUESTS, "text/plain; charset=utf-8", TOO_MANY.into());
        r.headers_mut().insert("retry-after", verdict.retry_after_secs.to_string().parse().unwrap());
        return Ok(r);
    }
    let (store_name, products) = load::load(&st.pool, store).await?;
    let rows = feed_rows(&products, origin, &store_name);
    let (body, ctype) = match format {
        Format::Csv => (feed_csv(&rows), "text/csv; charset=utf-8"),
        Format::Xml => {
            let desc = format!("{DESCRIPTION} {store_name}");
            (feed_xml(&rows, &store_name, origin, js_trim(&desc)), "application/xml; charset=utf-8")
        }
    };
    let mut r = text(StatusCode::OK, ctype, body);
    let h = r.headers_mut();
    h.insert("cache-control", CACHE_CONTROL.parse().unwrap());
    h.insert("x-robots-tag", "noindex".parse().unwrap());
    if format == Format::Csv {
        h.insert("content-disposition", "inline; filename=\"products.csv\"".parse().unwrap());
    }
    Ok(r)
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
    let format = match path {
        "/feeds/products.xml" => Format::Xml,
        "/feeds/products.csv" => Format::Csv,
        _ => return None,
    };
    Some(answer(st, store, origin, format).await)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cells() {
        let mut o = String::new();
        csv_cell("=1+2, \"x\"", true, &mut o);
        assert_eq!(o, "\"'=1+2, \"\"x\"\"\"");
        assert_eq!(encode_uri_component("a b/ü"), "a%20b%2F%C3%BC");
        assert_eq!(rupees(89900), "899.00");
    }
}
