//! /products.json: ports of lib/shopify-json/{load,shape,respond}.ts and the parts of
//! core theme-import/product-data.ts loadProducts that listProduct reads (in rupees, the request's market catalog applied).
use crate::rich::rich_text_html;
use crate::seo::{iso, SET_STORE};
use crate::{AnyErr, AppState};
use axum::{body::Body, http::StatusCode, response::Response};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const DEFAULT_LIMIT: i64 = 30;
const MAX_LIMIT: i64 = 250;
const MAX_PAGE: i64 = 100;
const CACHE_CONTROL: &str = "public, max-age=300, s-maxage=600, stale-while-revalidate=3600";

/// JS Number.parseInt(s, 10) as far as feedPaging needs it: NaN -> None.
pub(crate) fn parse_int(s: &str) -> Option<f64> {
    let t = s.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let v: f64 = digits.parse().ok()?;
    Some(if neg { -v } else { v })
}

/// URLSearchParams.get: the first value, form-decoded.
pub(crate) fn param(query: &str, name: &str) -> Option<String> {
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let dec = |s: &str| {
            percent_encoding::percent_decode_str(&s.replace('+', " ")).decode_utf8_lossy().into_owned()
        };
        if dec(k) == name {
            return Some(dec(v));
        }
    }
    None
}

pub fn feed_paging(query: &str) -> (i64, i64) {
    let int = |n: &str| parse_int(&param(query, n).unwrap_or_default());
    let limit = match int("limit") {
        Some(l) if l.is_finite() && l > 0.0 => (l.min(MAX_LIMIT as f64)) as i64,
        _ => DEFAULT_LIMIT,
    };
    let page = match int("page") {
        Some(p) if p.is_finite() && p > 0.0 => (p.min(MAX_PAGE as f64)) as i64,
        _ => 1,
    };
    (limit, page)
}

/// theme-import/numeric-id.ts numericId: the v7 UUID as a whole number, else the UUID string.
#[derive(Serialize, Clone)]
#[serde(untagged)]
pub(crate) enum NumId {
    N(i64),
    S(String),
}

pub(crate) fn numeric_id(id: &Uuid) -> NumId {
    let s = id.to_string();
    let b = s.as_bytes();
    if b[14] != b'7' {
        return NumId::S(s);
    }
    let ms_hex = format!("{}{}", &s[0..8], &s[9..13]);
    let ms = i64::from_str_radix(&ms_hex, 16).unwrap() - 1_577_836_800_000;
    if ms < 0 {
        return NumId::S(s);
    }
    NumId::N(ms * 4096 + i64::from_str_radix(&s[15..18], 16).unwrap())
}

pub(crate) fn rupees(paise: i64) -> String {
    let sign = if paise < 0 { "-" } else { "" };
    let a = paise.abs();
    format!("{sign}{}.{:02}", a / 100, a % 100)
}

// ---- JSON shapes, fields in listProduct's order ----
#[derive(Serialize, Clone)]
struct ImageOut {
    id: Option<NumId>,
    created_at: String,
    position: usize,
    updated_at: String,
    product_id: NumId,
    variant_ids: Vec<NumId>,
    src: String,
    width: Option<i32>,
    height: Option<i32>,
    alt: Option<String>,
}

#[derive(Serialize)]
struct VariantOut {
    id: NumId,
    title: String,
    option1: Option<String>,
    option2: Option<String>,
    option3: Option<String>,
    sku: String,
    requires_shipping: bool,
    taxable: bool,
    featured_image: Option<ImageOut>,
    available: bool,
    price: String,
    grams: i32,
    compare_at_price: Option<String>,
    position: usize,
    product_id: NumId,
    created_at: String,
    updated_at: String,
}

#[derive(Serialize)]
struct OptionOut {
    name: String,
    position: usize,
    values: Vec<String>,
}

#[derive(Serialize)]
struct ProductOut {
    id: NumId,
    title: String,
    handle: String,
    body_html: String,
    published_at: String,
    created_at: String,
    updated_at: String,
    vendor: String,
    product_type: String,
    tags: Option<Vec<String>>,
    variants: Vec<VariantOut>,
    images: Vec<ImageOut>,
    options: Vec<OptionOut>,
}

#[derive(Serialize)]
struct Page {
    products: Vec<ProductOut>,
}

// ---- SQL: the Drizzle queries of feedProducts + loadProducts ----
const Q_PAGE: &str = "select id, updated_at from product where status = 'active' and is_system_test = false \
  order by created_at desc, id asc limit $1 offset $2";
// Round 2 runs in the same transaction after the page's ids are known; ids = $1::uuid[].
const Q_FOUND: &str = "select p.id, p.handle, p.title, p.description, p.vendor, p.product_type, p.tags, \
  p.created_at, p.preorder_enabled, c.status, c.channels, \
  (nullif(current_setting('app.catalog_id', true), '') is null or p.id in ( \
     select cp.product_id from catalog_product cp where cp.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid \
     union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
     where cc.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid)) as sold_here \
  from product p left join preorder_campaign c on c.id = p.preorder_campaign_id \
  where p.id = any($1) and p.status = 'active'";
const Q_VARIANTS: &str = "select v.id, v.product_id, v.title, v.price_paise, v.mrp_paise, v.sku, v.weight_grams, \
  v.track_inventory, ss.on_hand, ss.reserved, v.media_id, m.url, v.preorder_override \
  from variant v \
  left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
             from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
  left join media m on m.id = v.media_id \
  where v.product_id = any($1) and v.archived_at is null and v.hidden_on_store = false \
  order by v.position asc";
const Q_IMAGES: &str = "select pm.product_id, m.id, m.url, m.alt, m.width, m.height, m.content_type \
  from product_media pm inner join media m on m.id = pm.media_id \
  where pm.product_id = any($1) order by pm.position asc";
const Q_OPTIONS: &str = "select po.product_id, po.name, pov.value \
  from product_option po left join product_option_value pov on pov.option_id = po.id \
  where po.product_id = any($1) order by po.position asc, pov.position asc";
// loadProducts asks these by variant id; by the same products' variants is the same rows.
const Q_VARIANT_MEDIA: &str = "select vm.variant_id, vm.media_id from variant_media vm \
  where vm.variant_id in (select id from variant where product_id = any($1) and archived_at is null and hidden_on_store = false) \
  order by vm.position asc";
const Q_VALUES: &str = "select vov.variant_id, pov.value from variant_option_value vov \
  inner join product_option_value pov on pov.id = vov.option_value_id \
  inner join product_option po on po.id = pov.option_id \
  where vov.variant_id in (select id from variant where product_id = any($1) and archived_at is null and hidden_on_store = false) \
  order by po.position asc";

struct Var {
    id: Uuid,
    title: String,
    price: Option<i32>,
    mrp: Option<i32>,
    sku: Option<String>,
    weight: Option<i32>,
    track: bool,
    on_hand: Option<i32>,
    reserved: Option<i32>,
    media_id: Option<Uuid>,
    image_url: Option<String>,
    preorder_override: Option<Value>,
}

struct Img {
    id: Uuid,
    url: String,
    alt: Option<String>,
    width: Option<i32>,
    height: Option<i32>,
    content_type: Option<String>,
}

fn group<K: std::hash::Hash + Eq, T>(rows: Vec<(K, T)>) -> HashMap<K, Vec<T>> {
    let mut m: HashMap<K, Vec<T>> = HashMap::new();
    for (k, v) in rows {
        m.entry(k).or_default().push(v);
    }
    m
}

async fn build(st: &AppState, store: Uuid, limit: i64, page: i64) -> Result<String, AnyErr> {
    let c = st.pool.get().await?;
    let set = c.prepare_cached(SET_STORE).await?;
    let q_page = c.prepare_cached(Q_PAGE).await?;
    let q_found = c.prepare_cached(Q_FOUND).await?;
    let q_vars = c.prepare_cached(Q_VARIANTS).await?;
    let q_imgs = c.prepare_cached(Q_IMAGES).await?;
    let q_opts = c.prepare_cached(Q_OPTIONS).await?;
    let q_vm = c.prepare_cached(Q_VARIANT_MEDIA).await?;
    let q_vals = c.prepare_cached(Q_VALUES).await?;
    let sid = store.to_string();
    let cat = crate::market::catalog_setting();
    let offset = (page - 1) * limit;
    type P<'a> = [&'a (dyn tokio_postgres::types::ToSql + Sync)];
    let p_set: &P = &[&sid, &cat];
    let p_page: &P = &[&limit, &offset];
    let result: Result<_, tokio_postgres::Error> = async {
        let (_, _, page_rows) = tokio::try_join!(
            c.batch_execute("begin"),
            c.query(&set, p_set),
            c.query(&q_page, p_page),
        )?;
        let ids: Vec<Uuid> = page_rows.iter().map(|r| r.get(0)).collect();
        if ids.is_empty() {
            return Ok((page_rows, vec![], vec![], vec![], vec![], vec![], vec![], ids));
        }
        let p_ids: &P = &[&ids];
        let (found, vars, imgs, opts, vm, vals) = tokio::try_join!(
            c.query(&q_found, p_ids),
            c.query(&q_vars, p_ids),
            c.query(&q_imgs, p_ids),
            c.query(&q_opts, p_ids),
            c.query(&q_vm, p_ids),
            c.query(&q_vals, p_ids),
        )?;
        Ok((page_rows, found, vars, imgs, opts, vm, vals, ids))
    }
    .await;
    let (page_rows, found, vars, imgs, opts, vm, vals, ids) = match result {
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

    let updated: HashMap<Uuid, DateTime<Utc>> = page_rows.iter().map(|r| (r.get(0), r.get(1))).collect();
    let vars_of = group(
        vars.iter()
            .map(|r| {
                (
                    r.get::<_, Uuid>(1),
                    Var {
                        id: r.get(0),
                        title: r.get(2),
                        price: r.get(3),
                        mrp: r.get(4),
                        sku: r.get(5),
                        weight: r.get(6),
                        track: r.get(7),
                        on_hand: r.get(8),
                        reserved: r.get(9),
                        media_id: r.get(10),
                        image_url: r.get(11),
                        preorder_override: r.get(12),
                    },
                )
            })
            .collect(),
    );
    let imgs_of = group(
        imgs.iter()
            .map(|r| {
                (
                    r.get::<_, Uuid>(0),
                    Img {
                        id: r.get(1),
                        url: r.get(2),
                        alt: r.get(3),
                        width: r.get(4),
                        height: r.get(5),
                        content_type: r.get(6),
                    },
                )
            })
            .collect(),
    );
    let opts_of = group(
        opts.iter()
            .map(|r| (r.get::<_, Uuid>(0), (r.get::<_, String>(1), r.get::<_, Option<String>>(2))))
            .collect(),
    );
    let vm_of = group(vm.iter().map(|r| (r.get::<_, Uuid>(0), r.get::<_, Uuid>(1))).collect());
    let vals_of = group(vals.iter().map(|r| (r.get::<_, Uuid>(0), r.get::<_, String>(1))).collect());
    let found_by: HashMap<Uuid, &tokio_postgres::Row> = found.iter().map(|r| (r.get(0), r)).collect();

    let mut out = Vec::with_capacity(ids.len());
    for id in &ids {
        let Some(p) = found_by.get(id) else { continue };
        let sold_here: bool = p.get(11);
        // keepUnsold is off on this path: products the catalog leaves out are dropped.
        if !sold_here {
            continue;
        }
        let title: String = p.get(2);
        let created: DateTime<Utc> = p.get(7);
        let upd = updated.get(id).copied().unwrap_or(created);
        let (at, updated_s) = (iso(&created), iso(&upd));
        let product_id = numeric_id(id);
        let preorder_enabled: bool = p.get(8);
        let c_status: Option<String> = p.get(9);
        let c_channels: Option<Vec<String>> = p.get(10);
        let campaign = c_status.as_deref() == Some("active")
            && c_channels.as_ref().is_some_and(|ch| ch.iter().any(|x| x == "online_store"));

        let no_vars = Vec::new();
        let pvars = vars_of.get(id).unwrap_or(&no_vars);
        let no_vals = Vec::new();
        let values_of = |v: &Var| vals_of.get(&v.id).unwrap_or(&no_vals);
        // Options: one list per name, values once each, then only values a shown variant uses.
        let mut opt_names: Vec<String> = Vec::new();
        let mut opt_map: HashMap<String, Vec<String>> = HashMap::new();
        for (name, value) in opts_of.get(id).map(|v| v.as_slice()).unwrap_or(&[]) {
            let list = opt_map.entry(name.clone()).or_insert_with(|| {
                opt_names.push(name.clone());
                Vec::new()
            });
            if let Some(v) = value {
                if !v.is_empty() && !list.contains(v) {
                    list.push(v.clone());
                }
            }
        }
        let variant_values: HashSet<&String> = pvars.iter().flat_map(|v| values_of(v).iter()).collect();
        let any_values = pvars.iter().any(|v| vals_of.contains_key(&v.id));
        let shown = |value: &String| variant_values.contains(value) || (!any_values && !pvars.is_empty());

        // Images (image/* or no type), alt = own alt ?? title, then the variants' shared value.
        let no_imgs = Vec::new();
        let pimgs = imgs_of.get(id).unwrap_or(&no_imgs);
        let lists: HashMap<Uuid, Vec<Uuid>> = pvars
            .iter()
            .map(|v| {
                let listed = vm_of.get(&v.id).cloned().unwrap_or_default();
                let l = if !listed.is_empty() { listed } else { v.media_id.into_iter().collect() };
                (v.id, l)
            })
            .collect();
        let shown_imgs: Vec<&Img> = pimgs
            .iter()
            .filter(|i| i.content_type.as_deref().unwrap_or("image/").starts_with("image/"))
            .collect();
        let mut alts: Vec<Option<String>> =
            shown_imgs.iter().map(|i| Some(i.alt.clone().unwrap_or_else(|| title.clone()))).collect();
        for (n, img) in shown_imgs.iter().enumerate() {
            let own = pimgs.iter().find(|i| i.id == img.id).and_then(|i| i.alt.clone());
            if own.is_some_and(|a| !a.is_empty()) {
                continue;
            }
            let owners: Vec<&Var> =
                pvars.iter().filter(|v| lists.get(&v.id).is_some_and(|l| l.contains(&img.id))).collect();
            let opts: Vec<&Vec<String>> = owners.iter().map(|v| values_of(v)).collect();
            if let Some(first) = opts.first() {
                let shared = first
                    .iter()
                    .enumerate()
                    .find(|(i, value)| opts.iter().all(|o| o.get(*i) == Some(*value)))
                    .map(|(_, v)| v.clone());
                if let Some(s) = shared.filter(|s| !s.is_empty()) {
                    alts[n] = Some(s);
                }
            }
        }
        // A variant shows an image when its media row has a url; v.image.id is then its media id.
        let var_image_id = |v: &Var| -> Option<Uuid> {
            if v.image_url.as_deref().is_some_and(|u| !u.is_empty()) {
                v.media_id
            } else {
                None
            }
        };
        let images: Vec<ImageOut> = shown_imgs
            .iter()
            .enumerate()
            .map(|(n, img)| ImageOut {
                id: Some(numeric_id(&img.id)),
                created_at: at.clone(),
                position: n + 1,
                updated_at: updated_s.clone(),
                product_id: product_id.clone(),
                variant_ids: pvars
                    .iter()
                    .filter(|v| var_image_id(v) == Some(img.id))
                    .map(|v| numeric_id(&v.id))
                    .collect(),
                src: img.url.clone(),
                width: img.width,
                height: img.height,
                alt: alts[n].clone(),
            })
            .collect();

        let variants: Vec<VariantOut> = pvars
            .iter()
            .enumerate()
            .map(|(n, v)| {
                let qty = if v.track {
                    (v.on_hand.unwrap_or(0) as i64 - v.reserved.unwrap_or(0) as i64).max(0)
                } else {
                    999
                };
                // resolvePreorderSettings(...).enabled
                let base = campaign || preorder_enabled;
                let ov = v.preorder_override.as_ref().filter(|o| !o.is_null());
                let preorder = match ov {
                    None => base,
                    Some(o) => base && o.get("enabled") != Some(&Value::Bool(false)),
                };
                let vals = values_of(v);
                let featured = var_image_id(v)
                    .and_then(|mid| shown_imgs.iter().position(|i| i.id == mid))
                    .map(|k| images[k].clone());
                VariantOut {
                    id: numeric_id(&v.id),
                    title: v.title.clone(),
                    option1: vals.first().cloned(),
                    option2: vals.get(1).cloned(),
                    option3: vals.get(2).cloned(),
                    sku: v.sku.clone().unwrap_or_default(),
                    requires_shipping: true,
                    taxable: true,
                    featured_image: featured,
                    available: v.price.is_some() && (qty > 0 || preorder),
                    price: rupees(v.price.unwrap_or(0) as i64),
                    grams: v.weight.unwrap_or(0),
                    compare_at_price: match (v.price, v.mrp) {
                        (Some(p), Some(m)) if m > p => Some(rupees(m as i64)),
                        _ => None,
                    },
                    position: n + 1,
                    product_id: product_id.clone(),
                    created_at: at.clone(),
                    updated_at: updated_s.clone(),
                }
            })
            .collect();

        let options: Vec<OptionOut> = opt_names
            .iter()
            .map(|name| (name, opt_map[name].iter().filter(|v| shown(v)).cloned().collect::<Vec<_>>()))
            .filter(|(_, vals)| !vals.is_empty())
            .enumerate()
            .map(|(i, (name, values))| OptionOut { name: name.clone(), position: i + 1, values })
            .collect();

        out.push(ProductOut {
            id: product_id.clone(),
            title,
            handle: p.get(1),
            body_html: rich_text_html(p.get::<_, Option<Value>>(3).as_ref()),
            published_at: at.clone(),
            created_at: at.clone(),
            updated_at: updated_s.clone(),
            vendor: p.get::<_, Option<String>>(4).unwrap_or_default(),
            product_type: p.get::<_, Option<String>>(5).unwrap_or_default(),
            tags: p.get(6),
            variants,
            images,
            options,
        });
    }
    Ok(serde_json::to_string(&Page { products: out })?)
}

pub async fn products_json(st: &AppState, store: Uuid, query: &str, _head: bool) -> Result<Response, AnyErr> {
    let (limit, page) = feed_paging(query);
    // Finished-body cache (CACHE_SECS), like Next's storeRead: kept apart per market catalog,
    // dropped on a store change (`store_changed`).
    let catalog = uuid::Uuid::parse_str(&crate::market::catalog_setting()).ok();
    let key = (store, catalog, limit, page);
    if let Some(ttl) = st.cache_ttl {
        if let Some((b, at)) = st.json_cache.lock().unwrap().get(&key) {
            if at.elapsed() < ttl {
                return Ok(json_response(b.as_ref().clone()));
            }
        }
    }
    let body = bytes::Bytes::from(build(st, store, limit, page).await?);
    if st.cache_ttl.is_some() {
        st.json_cache.lock().unwrap().insert(key, (std::sync::Arc::new(body.clone()), std::time::Instant::now()));
    }
    Ok(json_response(body))
}

fn json_response(body: bytes::Bytes) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "application/json; charset=utf-8")
        .header("cache-control", CACHE_CONTROL)
        .header("x-robots-tag", "noindex")
        .body(Body::from(body))
        .unwrap()
}
