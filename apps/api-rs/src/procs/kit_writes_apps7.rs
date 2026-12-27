//! Writes, apps group 7 (unswept): `reviews.judgeme.import` (`importJudgemeReviews`,
//! plugin-reviews/src/judgeme.ts). It reads the Judge.me export, matches rows to products (SKU,
//! Shopify product id through the importer's id map, handle), inserts the new reviews and their
//! photo addresses, marks the products' summaries stale, and queues the photo copy job on
//! `{apps}-jobs` (`enqueueAppJob`, through `bull_writer.rs`). Nothing here calls Judge.me: the
//! export is a file the merchant uploads; the photos are fetched later by the worker's job.
//!
//! Hand-backs: dates other than ISO with `Z`/an offset, a bare `YYYY-MM-DD` or
//! `YYYY-MM-DD HH:MM:SS UTC` (JS `new Date` reads many more, some as server-local time);
//! ratings JS `Number` reads in ways other than plain decimals (hex, `Infinity`); non-ASCII
//! headers, handles and emails (JS case mapping); a cut inside an emoji; an SKU or handle that
//! points at two products (TS keeps whichever row Postgres returns first); photos to copy with
//! no BullMQ connection configured.
use super::bull_writer::{self, Job, P};
use super::kit_writes_a::{back, parse_in};
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, In, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use chrono::{DateTime, NaiveDate, NaiveDateTime, Utc};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

type Ts = DateTime<Utc>;

const MAX_BYTES: usize = 4 * 1024 * 1024;
const MAX_ROWS: usize = 5000;

fn is_js_ws(c: char) -> bool {
    super::ai_client::is_js_ws(c)
}
fn js_trim(s: &str) -> &str {
    super::ai_client::js_trim(s)
}
fn cut(s: &str, n: usize) -> R<String> {
    super::ai_client::u16slice(s, n).ok_or_else(|| back("Judge.me text cut inside an emoji"))
}
fn ascii_lower(s: &str) -> R<String> {
    if !s.is_ascii() {
        return Err(back("non-ASCII Judge.me value (JS case mapping)"));
    }
    Ok(s.to_ascii_lowercase())
}

/// `parseCsv` (core catalog/import-csv.ts).
pub(super) fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let source = text.strip_prefix('\u{feff}').unwrap_or(text);
    let chars: Vec<char> = source.chars().collect();
    let (mut rows, mut row, mut field, mut quoted) = (Vec::new(), Vec::new(), String::new(), false);
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if quoted {
            if ch == '"' {
                if chars.get(i + 1) == Some(&'"') {
                    field.push('"');
                    i += 1;
                } else {
                    quoted = false;
                }
            } else {
                field.push(ch);
            }
        } else if ch == '"' {
            quoted = true;
        } else if ch == ',' {
            row.push(std::mem::take(&mut field));
        } else if ch == '\n' || ch == '\r' {
            if ch == '\r' && chars.get(i + 1) == Some(&'\n') {
                i += 1;
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else {
            field.push(ch);
        }
        i += 1;
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows.into_iter().filter(|r: &Vec<String>| r.iter().any(|c| !js_trim(c).is_empty())).collect()
}

const COLUMNS: [(&str, &[&str]); 16] = [
    ("id", &["id", "review_id", "external_id"]),
    ("title", &["title", "review_title"]),
    ("body", &["body", "review_body", "content", "review"]),
    ("rating", &["rating", "stars"]),
    ("date", &["review_date", "created_at", "date"]),
    ("name", &["reviewer_name", "name", "author"]),
    ("email", &["reviewer_email", "email"]),
    ("handle", &["product_handle", "handle"]),
    ("productId", &["product_id", "shopify_product_id"]),
    ("productTitle", &["product_title", "product_name"]),
    ("sku", &["product_sku", "sku"]),
    ("pictures", &["picture_urls", "pictures", "photo_urls", "image_urls"]),
    ("reply", &["reply", "store_reply", "shop_reply"]),
    ("replyDate", &["reply_date", "replied_at"]),
    ("verified", &["verified_buyer", "verified", "is_verified_buyer", "verified_purchase"]),
    ("curated", &["curated", "status"]),
];

/// `new Date(v.trim())` for the forms both sides read alike; None for blank.
fn js_date(v: &str) -> R<Option<Ts>> {
    let v = js_trim(v);
    if v.is_empty() {
        return Ok(None);
    }
    if !v.is_ascii() {
        return Err(back("Judge.me date JS may read differently"));
    }
    if v.len() == 10 && v.as_bytes()[4] == b'-' && v.as_bytes()[7] == b'-' {
        return match NaiveDate::parse_from_str(v, "%Y-%m-%d") {
            Ok(d) => Ok(Some(d.and_hms_opt(0, 0, 0).unwrap_or_default().and_utc())),
            Err(_) => Err(back("Judge.me date JS may read differently")),
        };
    }
    if let Some(rest) = v.strip_suffix(" UTC") {
        if let Ok(d) = NaiveDateTime::parse_from_str(rest, "%Y-%m-%d %H:%M:%S") {
            return Ok(Some(d.and_utc()));
        }
    }
    let iso = v.len() >= 20 && v.as_bytes()[10] == b'T' && (v.ends_with('Z') || v[v.len() - 6..].starts_with(['+', '-']));
    if iso {
        if let Ok(d) = DateTime::parse_from_rfc3339(v) {
            let year = v[..4].parse::<i32>().unwrap_or(0);
            if (1000..=9999).contains(&year) {
                return Ok(Some(d.with_timezone(&Utc)));
            }
        }
    }
    Err(back("Judge.me date JS may read differently"))
}

/// `Math.round(Number(v))` (v trimmed); None for NaN.
fn js_rating(v: &str) -> R<Option<f64>> {
    if v.is_empty() {
        return Ok(Some(0.0));
    }
    let b = v.as_bytes();
    let body = v.strip_prefix(['+', '-']).unwrap_or(v);
    let plain = !body.is_empty()
        && body.chars().all(|c| c.is_ascii_digit() || c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-')
        && body.chars().next().is_some_and(|c| c.is_ascii_digit() || c == '.');
    if plain {
        return match v.parse::<f64>() {
            Ok(n) => Ok(Some((n + 0.5).floor())),
            Err(_) => Ok(None),
        };
    }
    let lower = v.to_ascii_lowercase();
    if lower.contains("infinity") || (b.len() > 1 && b[0] == b'0' && matches!(b[1], b'x' | b'X' | b'o' | b'O' | b'b' | b'B')) {
        return Err(back("Judge.me rating JS reads as a number"));
    }
    Ok(None)
}

/// `truthy`: `/^(true|yes|y|1|verified|verified[ _-]?buyer|buyer)$/i`.
fn truthy(v: &str) -> bool {
    let t = js_trim(v);
    if !t.is_ascii() {
        return false;
    }
    let l = t.to_ascii_lowercase();
    if matches!(l.as_str(), "true" | "yes" | "y" | "1" | "verified" | "buyer") {
        return true;
    }
    l.strip_prefix("verified").is_some_and(|r| matches!(r, "buyer" | " buyer" | "_buyer" | "-buyer"))
}

/// `curationOf`.
fn curation_of(raw: &str) -> &'static str {
    let lower: String = js_trim(raw).chars().map(|c| c.to_ascii_lowercase()).collect();
    let mut v = String::new();
    let mut run = false;
    for c in lower.chars() {
        if is_js_ws(c) || c == '_' {
            if !run {
                v.push('-');
            }
            run = true;
        } else {
            v.push(c);
            run = false;
        }
    }
    match v.as_str() {
        "spam" | "hidden" | "unpublished" | "archived" | "rejected" => "hidden",
        "not-yet" | "pending" | "unreviewed" | "awaiting" => "pending",
        _ => "ok",
    }
}

/// `shopifyId`.
fn shopify_id(raw: &str) -> String {
    let digits = if raw.len() >= 22 && raw.is_char_boundary(22) && raw[..22].eq_ignore_ascii_case("gid://shopify/Product/") { &raw[22..] } else { raw };
    if (1..=20).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit()) {
        digits.to_string()
    } else {
        String::new()
    }
}

/// `pictureUrls`.
fn picture_urls(raw: &str) -> Vec<String> {
    raw.split(|c: char| is_js_ws(c) || matches!(c, ',' | ';' | '|'))
        .map(js_trim)
        .filter(|u| {
            let l = u.to_ascii_lowercase();
            ((l.starts_with("http://") && u.len() > 7) || (l.starts_with("https://") && u.len() > 8)) && !u.chars().any(is_js_ws)
        })
        .take(5)
        .map(String::from)
        .collect()
}

fn fingerprint(parts: &[&str]) -> String {
    let h = Sha256::digest(parts.join("\u{1f}").as_bytes());
    let hex: String = h.iter().map(|b| format!("{b:02x}")).collect();
    format!("fp:{}", &hex[..32])
}

struct Row {
    line: usize,
    product_title: String,
    external_id: String,
    title: String,
    body: String,
    rating: i32,
    date: Option<Ts>,
    name: String,
    email: String,
    handle: String,
    shopify: String,
    sku: String,
    pictures: Vec<String>,
    reply: String,
    reply_date: Option<Ts>,
    verified: bool,
    curation: &'static str,
    store: bool,
}

/// `parseJudgemeCsv`: Ok(Err(code)) for `{ ok: false, error }`.
fn parse_judgeme(text: &str) -> R<Result<(Vec<Row>, i64), &'static str>> {
    if js_trim(text).is_empty() {
        return Ok(Err("empty"));
    }
    if text.len() > MAX_BYTES {
        return Ok(Err("too_large"));
    }
    let table = parse_csv(text);
    let Some((header, lines)) = table.split_first() else { return Ok(Err("empty")) };
    let mut names = Vec::new();
    for h in header {
        let l = ascii_lower(js_trim(h))?;
        let mut n = String::new();
        let mut run = false;
        for c in l.chars() {
            if is_js_ws(c) || c == '-' {
                if !run {
                    n.push('_');
                }
                run = true;
            } else {
                n.push(c);
                run = false;
            }
        }
        names.push(n);
    }
    let at: HashMap<&str, Option<usize>> = COLUMNS.iter().map(|(f, opts)| (*f, opts.iter().find_map(|o| names.iter().position(|n| n == o)))).collect();
    if at["rating"].is_none() || (at["handle"].is_none() && at["sku"].is_none() && at["productId"].is_none()) {
        return Ok(Err("not_judgeme"));
    }
    if lines.len() > MAX_ROWS {
        return Ok(Err("too_large"));
    }
    let mut rows = Vec::new();
    let mut skipped = 0i64;
    for (li, r) in lines.iter().enumerate() {
        let cell = |f: &str| at[f].map(|i| js_trim(r.get(i).map(String::as_str).unwrap_or("")).to_string()).unwrap_or_default();
        let rating = js_rating(&cell("rating"))?;
        let handle = ascii_lower(&cell("handle"))?;
        let sku = cell("sku");
        let shopify = shopify_id(&cell("productId"));
        if r.iter().all(|c| js_trim(c).is_empty()) {
            continue;
        }
        let Some(rating) = rating.filter(|n| (1.0..=5.0).contains(n)) else {
            skipped += 1;
            continue;
        };
        let title = cut(&cell("title"), 150)?;
        let body = cut(&cell("body"), 5000)?;
        let name = cut(&cell("name"), 80)?;
        let email = cut(&ascii_lower(&cell("email"))?, 254)?;
        let raw_date = cell("date");
        let id = cell("id");
        let rating_s = format!("{}", rating as i64);
        let external_id = if !id.is_empty() {
            format!("judgeme:{id}")
        } else {
            fingerprint(&[&handle, &sku, &email, &name, &raw_date, &rating_s, &title, &body])
        };
        let product_title = cut(&cell("productTitle"), 255)?;
        rows.push(Row {
            line: li + 1,
            product_title,
            external_id,
            title,
            body,
            rating: rating as i32,
            date: js_date(&raw_date)?,
            name,
            email,
            store: handle.is_empty() && sku.is_empty() && shopify.is_empty(),
            handle,
            shopify,
            sku,
            pictures: picture_urls(&cell("pictures")),
            reply: cut(&cell("reply"), 2000)?,
            reply_date: js_date(&cell("replyDate"))?,
            verified: truthy(&cell("verified")),
            curation: curation_of(&cell("curated")),
        });
    }
    Ok(Ok((rows, skipped)))
}

fn uniq<'a>(rows: &'a [Row], f: impl Fn(&'a Row) -> &'a str) -> Vec<String> {
    let mut seen = HashSet::new();
    rows.iter().map(|r| f(r).to_string()).filter(|s| !s.is_empty() && seen.insert(s.clone())).collect()
}

/// `matchJudgemeRows`: per row (product id, result).
async fn match_rows(ctx: &Ctx<'_>, rows: &[Row]) -> R<Vec<(Option<Uuid>, &'static str)>> {
    let skus = uniq(rows, |r| &r.sku);
    let ids: Vec<String> = uniq(rows, |r| &r.shopify).into_iter().map(|i| format!("gid://shopify/Product/{i}")).collect();
    let handles = uniq(rows, |r| &r.handle);
    let mut by_sku: HashMap<String, Uuid> = HashMap::new();
    for r in query_c(ctx, r#"select "sku", "product_id" from "variant" where "variant"."sku" = any($1)"#, &[&skus]).await? {
        let (s, p): (String, Uuid) = (r.get(0), r.get(1));
        if by_sku.get(&s).is_some_and(|q| *q != p) {
            return Err(back("an SKU in the export points at two products"));
        }
        by_sku.insert(s, p);
    }
    let mut by_id: HashMap<String, Uuid> = HashMap::new();
    for r in query_c(ctx, r#"select m.source_id, m.local_id from shopify_import_mapping m join "product" p on p.id = m.local_id where m.resource = 'products' and m.source_id = any($1)"#, &[&ids]).await? {
        let (s, l): (String, Uuid) = (r.get(0), r.get(1));
        let key = s.rsplit('/').next().unwrap_or("").to_string();
        if by_id.get(&key).is_some_and(|q| *q != l) {
            return Err(back("a Shopify id maps to two products"));
        }
        by_id.insert(key, l);
    }
    let mut by_handle: HashMap<String, Uuid> = HashMap::new();
    for r in query_c(ctx, r#"select "handle", "id" from "product" where lower("product"."handle") = any($1)"#, &[&handles]).await? {
        let (h, id): (String, Uuid) = (r.get(0), r.get(1));
        let key = ascii_lower(&h)?;
        if by_handle.get(&key).is_some_and(|q| *q != id) {
            return Err(back("a handle matches two products"));
        }
        by_handle.insert(key, id);
    }
    let externals: Vec<String> = rows.iter().map(|r| r.external_id.clone()).collect();
    let existing: HashSet<String> = query_c(ctx, r#"select "external_id" from "review" where "review"."external_id" = any($1)"#, &[&externals]).await?.iter().filter_map(|r| r.get::<_, Option<String>>(0)).collect();
    Ok(rows
        .iter()
        .map(|r| {
            let sku = if r.sku.is_empty() { None } else { by_sku.get(&r.sku).copied() };
            let id = if r.shopify.is_empty() { None } else { by_id.get(&r.shopify).copied() };
            let handle = if r.handle.is_empty() { None } else { by_handle.get(&r.handle).copied() };
            if existing.contains(&r.external_id) {
                (sku.or(id).or(handle), "imported")
            } else if sku.is_some() {
                (sku, "sku")
            } else if id.is_some() {
                (id, "product_id")
            } else if handle.is_some() {
                (handle, "handle")
            } else if r.store {
                (None, "store")
            } else {
                (None, "none")
            }
        })
        .collect())
}

#[derive(Default)]
struct Cols {
    product: Vec<Option<Uuid>>,
    rating: Vec<i32>,
    title: Vec<String>,
    body: Vec<String>,
    name: Vec<String>,
    email: Vec<Option<String>>,
    status: Vec<String>,
    verified: Vec<bool>,
    external: Vec<String>,
    reply: Vec<Option<String>>,
    reply_at: Vec<Option<Ts>>,
    published: Vec<Option<Ts>>,
    hidden: Vec<Option<Ts>>,
    created: Vec<Ts>,
}

/// `reviews.judgeme.import`.
pub async fn reviews_judgeme_import(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_reviews_judgeme_import"), &i)?;
    super::kit::require_app(ctx, "reviews", "Install the Reviews app first").await?;
    let csv = input.get("csv").and_then(Value::as_str).unwrap_or("");
    let copy = input.get("copyPhotos") == Some(&json!(true));
    let publish = input.get("publish") == Some(&json!(true));
    let unmatched_as_store = input.get("unmatchedAsStore") == Some(&json!(true));
    let out = match parse_judgeme(csv)? {
        Err(code) => V::obj().set("ok", false).set("error", code).build(),
        Ok((rows, _)) => {
            let matches = match_rows(ctx, &rows).await?;
            let now = Utc::now();
            // rowsToImport
            let todo: Vec<(&Row, Option<Uuid>)> = rows
                .iter()
                .zip(&matches)
                .filter_map(|(r, (p, m))| match *m {
                    "imported" => None,
                    "none" => unmatched_as_store.then_some((r, None)),
                    _ => Some((r, *p)),
                })
                .collect();
            let (mut imported, mut store_reviews, mut photos) = (0i64, 0i64, 0i64);
            let mut touched: Vec<Uuid> = Vec::new();
            if !todo.is_empty() {
                let mut c = Cols::default();
                for (r, p) in &todo {
                    let status = if r.curation == "hidden" {
                        "hidden"
                    } else if r.curation == "pending" || !publish {
                        "pending"
                    } else {
                        "published"
                    };
                    let written = r.date.unwrap_or(now);
                    c.product.push(*p);
                    c.rating.push(r.rating);
                    c.title.push(r.title.clone());
                    c.body.push(r.body.clone());
                    c.name.push(if r.name.is_empty() { "Customer".into() } else { r.name.clone() });
                    c.email.push((!r.email.is_empty()).then(|| r.email.clone()));
                    c.status.push(status.into());
                    c.verified.push(r.verified);
                    c.external.push(r.external_id.clone());
                    c.reply.push((!r.reply.is_empty()).then(|| r.reply.clone()));
                    c.reply_at.push((!r.reply.is_empty()).then(|| r.reply_date.unwrap_or(written)));
                    c.published.push((status == "published").then_some(now));
                    c.hidden.push((status == "hidden").then_some(now));
                    c.created.push(written);
                }
                let inserted = query_c(
                    ctx,
                    &format!(
                        // rust-api-ok: NEW_ID_SQL is a fixed fragment; one statement for the whole file
                        r#"insert into "review" ("id", "store_id", "product_id", "rating", "title", "body", "reviewer_name", "reviewer_email", "status", "verified_buyer", "source", "external_id", "reply", "reply_at", "published_at", "hidden_at", "created_at", "updated_at") select {NEW_ID_SQL}, $1, t.p, t.r, t.ti, t.b, t.n, t.e, t.s, t.v, 'judgeme', t.x, t.re, t.ra, t.pa, t.ha, t.c, $16 from unnest($2::uuid[], $3::int[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::bool[], $10::text[], $11::text[], $12::timestamptz[], $13::timestamptz[], $14::timestamptz[], $15::timestamptz[]) with ordinality as t(p, r, ti, b, n, e, s, v, x, re, ra, pa, ha, c, o) order by t.o on conflict do nothing returning "id", "external_id", "product_id""#
                    ),
                    &[&ctx.scope.member.store_id, &c.product, &c.rating, &c.title, &c.body, &c.name, &c.email, &c.status, &c.verified, &c.external, &c.reply, &c.reply_at, &c.published, &c.hidden, &c.created, &now],
                )
                .await?;
                imported = inserted.len() as i64;
                let (mut m_review, mut m_url, mut m_pos): (Vec<Uuid>, Vec<String>, Vec<i32>) = Default::default();
                for ins in &inserted {
                    let (id, ext, product): (Uuid, Option<String>, Option<Uuid>) = (ins.get(0), ins.get(1), ins.get(2));
                    match product {
                        None => store_reviews += 1,
                        Some(p) if !touched.contains(&p) => touched.push(p),
                        Some(_) => {}
                    }
                    if !copy {
                        continue;
                    }
                    if let Some((row, _)) = todo.iter().find(|(r, _)| Some(&r.external_id) == ext.as_ref()) {
                        for (pos, url) in row.pictures.iter().enumerate() {
                            m_review.push(id);
                            m_url.push(url.clone());
                            m_pos.push(pos as i32);
                        }
                    }
                }
                if !m_review.is_empty() {
                    photos = m_review.len() as i64;
                    exec_c(
                        ctx,
                        // rust-api-ok: NEW_ID_SQL is a fixed fragment
                        &format!(r#"insert into "review_media" ("id", "store_id", "review_id", "source_url", "position") select {NEW_ID_SQL}, $1, t.r, t.u, t.p from unnest($2::uuid[], $3::text[], $4::int[]) with ordinality as t(r, u, p, o) order by t.o"#),
                        &[&ctx.scope.member.store_id, &m_review, &m_url, &m_pos],
                    )
                    .await?;
                }
            }
            // markSummariesStale
            if !touched.is_empty() {
                let own: Vec<Uuid> = query_c(ctx, r#"select "id" from "product" where ("product"."store_id" = $1 and "product"."id" = any($2))"#, &[&ctx.scope.member.store_id, &touched]).await?.iter().map(|r| r.get(0)).collect();
                if !own.is_empty() {
                    exec_c(
                        ctx,
                        // rust-api-ok: NEW_ID_SQL is a fixed fragment
                        &format!(r#"insert into "review_summary" ("id", "store_id", "product_id", "stale", "updated_at") select {NEW_ID_SQL}, $1, p, true, $3 from unnest($2::uuid[]) as p on conflict ("store_id", "product_id") do update set "stale" = true, "updated_at" = $3"#),
                        &[&ctx.scope.member.store_id, &own, &now],
                    )
                    .await?;
                }
            }
            let already = matches.iter().filter(|(_, m)| *m == "imported").count() as i64;
            let no_match = matches.iter().filter(|(_, m)| *m == "none").count() as i64;
            if photos > 0 {
                if !bull_writer::configured() {
                    return Err(back("photos to copy but no BullMQ connection (TS queues the job)"));
                }
                let data_json = json!({ "storeId": ctx.scope.member.store_id.to_string(), "pluginId": "reviews", "name": "copy-photos", "data": {} }).to_string();
                let opts = vec![
                    ("attempts", P::n(3)),
                    ("backoff", P::Map(vec![("type".into(), P::s("exponential")), ("delay".into(), P::n(5000))])),
                    ("removeOnComplete", P::Bool(true)),
                ];
                bull_writer::add(Job { queue: "{apps}-jobs", name: "reviews:copy-photos", data_json, job_id: String::new(), delay: 0, opts }).await;
            }
            V::obj()
                .set("ok", true)
                .set("imported", imported)
                .set("storeReviews", store_reviews)
                .set("alreadyHere", already)
                .set("noMatch", if unmatched_as_store { 0 } else { no_match })
                .set("photosToCopy", photos)
                .build()
        }
    };
    record_change(ctx, "reviews.judgeme.import", &i, &out).await;
    Ok(out)
}

/// `reviews.judgeme.preview` (`previewJudgemeImport`): counts and the first 50 rows with their match.
pub async fn reviews_judgeme_preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_reviews_judgeme_preview"), &i)?;
    super::kit::require_app(ctx, "reviews", "Install the Reviews app first").await?;
    let csv = input.get("csv").and_then(Value::as_str).unwrap_or("");
    let (rows, skipped) = match parse_judgeme(csv)? {
        Err(code) => return Ok(V::obj().set("ok", false).set("error", code).build()),
        Ok(x) => x,
    };
    let matches = match_rows(ctx, &rows).await?;
    // countJudgemeRows
    let (mut ready, mut store, mut no_match, mut already, mut photos) = (0i64, 0i64, 0i64, 0i64, 0i64);
    let mut missing: Vec<(String, i64)> = Vec::new();
    for (row, (_, m)) in rows.iter().zip(&matches) {
        match *m {
            "imported" => already += 1,
            "none" => {
                no_match += 1;
                let name = if !row.handle.is_empty() { row.handle.clone() } else if !row.sku.is_empty() { row.sku.clone() } else { format!("#{}", row.shopify) };
                match missing.iter_mut().find(|(n, _)| *n == name) {
                    Some(x) => x.1 += 1,
                    None => missing.push((name, 1)),
                }
            }
            r => {
                if r == "store" {
                    store += 1;
                } else {
                    ready += 1;
                }
                photos += row.pictures.len() as i64;
            }
        }
    }
    missing.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| crate::collate::locale_cmp(&a.0, &b.0)));
    let unmatched: Vec<V> = missing.iter().take(25).map(|(p, n)| V::obj().set("product", p.clone()).set("reviews", *n).build()).collect();
    let mut shown = Vec::new();
    for (row, (_, m)) in rows.iter().zip(&matches).take(50) {
        let product = [&row.product_title, &row.handle, &row.sku, &row.shopify].into_iter().find(|s| !s.is_empty()).cloned().unwrap_or_default();
        let title = if row.title.is_empty() { cut(&row.body, 60)? } else { row.title.clone() };
        shown.push(V::obj().set("line", row.line as i64).set("product", product).set("rating", row.rating as i64).set("title", title).set("reviewer", row.name.clone()).set("result", *m).build());
    }
    Ok(V::obj()
        .set("ok", true)
        .set("total", rows.len() as i64)
        .set("ready", ready)
        .set("store", store)
        .set("noMatch", no_match)
        .set("already", already)
        .set("photos", photos)
        .set("unmatched", V::A(unmatched))
        .set("skipped", skipped)
        .set("rows", V::A(shown))
        .build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_rules() {
        assert_eq!(curation_of(" Not yet "), "pending");
        assert_eq!(curation_of("spam"), "hidden");
        assert_eq!(curation_of("ok"), "ok");
        assert!(truthy("Verified Buyer") && truthy("1") && !truthy("no"));
        assert_eq!(shopify_id("gid://shopify/Product/123"), "123");
        assert_eq!(shopify_id("12a"), "");
        assert_eq!(picture_urls(" https://a/x.jpg, ftp://b | http://c/y.png"), vec!["https://a/x.jpg", "http://c/y.png"]);
        assert_eq!(js_rating("4.5").ok().flatten(), Some(5.0));
        assert_eq!(js_rating("x").ok().flatten(), None);
        assert!(js_rating("0x5").is_err());
        assert_eq!(js_date("2024-01-02").ok().flatten().map(|d| d.to_rfc3339()), Some("2024-01-02T00:00:00+00:00".into()));
        assert!(js_date("01/02/2024").is_err());
        assert_eq!(fingerprint(&["a", "b"]).len(), 35);
    }

    #[test]
    fn parses_an_export() {
        let csv = "title,body,rating,review_date,reviewer_name,reviewer_email,product_handle,curated\nGreat,Nice pad,5,2024-01-02,Asha,A@X.COM,Glass-Pad,ok\n,,9,,,,,\n";
        let rows = match parse_judgeme(csv) {
            Ok(Ok((r, _))) => r,
            _ => panic!("parse"),
        };
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].handle.as_str(), rows[0].email.as_str(), rows[0].rating), ("glass-pad", "a@x.com", 5));
        assert!(rows[0].external_id.starts_with("fp:"));
        assert!(matches!(parse_judgeme("a,b\n1,2"), Ok(Err("not_judgeme"))));
    }
}
