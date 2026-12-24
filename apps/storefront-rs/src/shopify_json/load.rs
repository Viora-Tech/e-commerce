//! Loading for the Shopify JSON: ports of lib/shopify-json/load.ts (feedProduct,
//! feedCollectionProducts, feedCollections) and core theme-import/product-data.ts loadProducts /
//! activeCollectionRows, in rupees, limited to the request's market catalog (`app.catalog_id`).
use crate::rich::rich_text_html;
use crate::seo::SET_STORE;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use deadpool_postgres::Client;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use tokio_postgres::types::ToSql;
use uuid::Uuid;

pub type Params<'a> = [&'a (dyn ToSql + Sync)];

/// One store-scoped transaction, like withStore: `begin`, `set_config('app.store_id')`, the
/// work, then `commit` (or `rollback` on an error).
pub struct Tx {
    c: Client,
}

impl Tx {
    pub async fn begin(pool: &deadpool_postgres::Pool, store: Uuid) -> Result<Tx, AnyErr> {
        let c = pool.get().await?;
        c.batch_execute("begin").await?;
        let set = c.prepare_cached(SET_STORE).await?;
        let sid = store.to_string();
        let cat = crate::market::catalog_setting();
        if let Err(e) = c.query(&set, &[&sid, &cat]).await {
            let _ = c.batch_execute("rollback").await;
            return Err(e.into());
        }
        Ok(Tx { c })
    }

    pub async fn query(&self, sql: &str, p: &Params<'_>) -> Result<Vec<tokio_postgres::Row>, tokio_postgres::Error> {
        let st = self.c.prepare_cached(sql).await?;
        self.c.query(&st, p).await
    }

    pub async fn commit(self) -> Result<(), AnyErr> {
        self.c.batch_execute("commit").await?;
        Ok(())
    }

    pub async fn rollback(self) {
        let _ = self.c.batch_execute("rollback").await;
    }
}

/// Runs `f` in a store transaction; commits on success, rolls back on error.
#[macro_export]
macro_rules! in_store {
    ($pool:expr, $store:expr, |$tx:ident| $body:expr) => {{
        let $tx = $crate::shopify_json::load::Tx::begin($pool, $store).await?;
        let r: Result<_, $crate::AnyErr> = async { $body }.await;
        match r {
            Ok(v) => {
                $tx.commit().await?;
                Ok::<_, $crate::AnyErr>(v)
            }
            Err(e) => {
                $tx.rollback().await;
                Err(e)
            }
        }
    }};
}

// ---- loadProducts: LiquidProductData ----
#[derive(Clone)]
pub struct Image {
    /// Product images always have an id; a variant's own image outside the gallery may not.
    pub id: Option<Uuid>,
    pub url: String,
    pub alt: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

pub struct Variant {
    pub id: Uuid,
    pub title: String,
    pub price: i64,
    pub compare_at: Option<i64>,
    pub available: bool,
    pub inventory_quantity: i64,
    pub preorder: bool,
    pub sku: Option<String>,
    pub barcode: Option<String>,
    pub weight: Option<i32>,
    pub options: Vec<String>,
    pub image: Option<Image>,
}

pub struct Opt {
    pub name: String,
    pub values: Vec<String>,
}

pub struct Product {
    pub id: Uuid,
    pub handle: String,
    pub title: String,
    pub description_html: String,
    pub vendor: String,
    pub kind: String,
    pub tags: Vec<String>,
    pub images: Vec<Image>,
    pub options: Vec<Opt>,
    pub created_at: DateTime<Utc>,
    /// FeedProduct.updatedAt (the listing row's), else created_at.
    pub updated_at: DateTime<Utc>,
}

pub struct Loaded {
    pub p: Product,
    pub variants: Vec<Variant>,
}

const Q_FOUND: &str = "select p.id, p.handle, p.title, p.description, p.vendor, p.product_type, p.tags, \
  p.created_at, p.preorder_enabled, c.status, c.channels, p.updated_at \
  from product p left join preorder_campaign c on c.id = p.preorder_campaign_id \
  where p.id = any($1) and p.status = 'active' \
  and (nullif(current_setting('app.catalog_id', true), '') is null or p.id in ( \
     select cp.product_id from catalog_product cp where cp.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid \
     union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
     where cc.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid))";
const Q_VARIANTS: &str = "select v.id, v.product_id, v.title, v.price_paise, v.mrp_paise, v.sku, v.weight_grams, \
  v.track_inventory, ss.on_hand, ss.reserved, v.media_id, m.url, v.preorder_override, v.barcode \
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
const Q_VARIANT_MEDIA: &str = "select vm.variant_id, vm.media_id from variant_media vm \
  where vm.variant_id = any($1) order by vm.position asc";
const Q_VALUES: &str = "select vov.variant_id, pov.value from variant_option_value vov \
  inner join product_option_value pov on pov.id = vov.option_value_id \
  inner join product_option po on po.id = pov.option_id \
  where vov.variant_id = any($1) order by po.position asc";

fn group<K: std::hash::Hash + Eq, T>(rows: impl IntoIterator<Item = (K, T)>) -> HashMap<K, Vec<T>> {
    let mut m: HashMap<K, Vec<T>> = HashMap::new();
    for (k, v) in rows {
        m.entry(k).or_default().push(v);
    }
    m
}

struct VarRow {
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
    barcode: Option<String>,
}

struct ImgRow {
    id: Uuid,
    url: String,
    alt: Option<String>,
    width: Option<i32>,
    height: Option<i32>,
    content_type: Option<String>,
}

/// loadProducts(tx, ids) in rupees: products in the order given, drafts, unknown ids and products
/// the request's market catalog leaves out (`app.catalog_id`, keepUnsold off) left out.
/// `updated` gives each product's listing date (else its created_at).
pub async fn load_products(
    tx: &Tx,
    ids: &[Uuid],
    updated: &HashMap<Uuid, DateTime<Utc>>,
) -> Result<Vec<Loaded>, AnyErr> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let ids_v: Vec<Uuid> = ids.to_vec();
    let p: &Params = &[&ids_v];
    let found = tx.query(Q_FOUND, p).await?;
    let vars = tx.query(Q_VARIANTS, p).await?;
    let imgs = tx.query(Q_IMAGES, p).await?;
    let opts = tx.query(Q_OPTIONS, p).await?;
    let var_ids: Vec<Uuid> = vars.iter().map(|r| r.get(0)).collect();
    let (vm, vals) = if var_ids.is_empty() {
        (vec![], vec![])
    } else {
        let pv: &Params = &[&var_ids];
        (tx.query(Q_VARIANT_MEDIA, pv).await?, tx.query(Q_VALUES, pv).await?)
    };

    let vars_of = group(vars.iter().map(|r| {
        (
            r.get::<_, Uuid>(1),
            VarRow {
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
                barcode: r.get(13),
            },
        )
    }));
    let imgs_of = group(imgs.iter().map(|r| {
        (
            r.get::<_, Uuid>(0),
            ImgRow {
                id: r.get(1),
                url: r.get(2),
                alt: r.get(3),
                width: r.get(4),
                height: r.get(5),
                content_type: r.get(6),
            },
        )
    }));
    let opts_of = group(opts.iter().map(|r| (r.get::<_, Uuid>(0), (r.get::<_, String>(1), r.get::<_, Option<String>>(2)))));
    let vm_of = group(vm.iter().map(|r| (r.get::<_, Uuid>(0), r.get::<_, Uuid>(1))));
    let vals_of = group(vals.iter().map(|r| (r.get::<_, Uuid>(0), r.get::<_, String>(1))));
    let found_by: HashMap<Uuid, &tokio_postgres::Row> = found.iter().map(|r| (r.get(0), r)).collect();

    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        let Some(row) = found_by.get(id) else { continue };
        let title: String = row.get(2);
        let created: DateTime<Utc> = row.get(7);
        let preorder_enabled: bool = row.get(8);
        let c_status: Option<String> = row.get(9);
        let c_channels: Option<Vec<String>> = row.get(10);
        let campaign = c_status.as_deref() == Some("active")
            && c_channels.as_ref().is_some_and(|ch| ch.iter().any(|x| x == "online_store"));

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
        let no_rows: Vec<VarRow> = Vec::new();
        let pvars = vars_of.get(id).unwrap_or(&no_rows);
        let no_vals = Vec::new();
        let values_of = |v: &VarRow| vals_of.get(&v.id).unwrap_or(&no_vals);
        let variant_values: HashSet<&String> = pvars.iter().flat_map(|v| values_of(v).iter()).collect();
        let any_values = pvars.iter().any(|v| vals_of.contains_key(&v.id));
        let shown = |value: &String| variant_values.contains(value) || (!any_values && !pvars.is_empty());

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
        let mut images: Vec<Image> = pimgs
            .iter()
            .filter(|i| i.content_type.as_deref().unwrap_or("image/").starts_with("image/"))
            .map(|i| Image {
                id: Some(i.id),
                url: i.url.clone(),
                alt: i.alt.clone().unwrap_or_else(|| title.clone()),
                width: i.width,
                height: i.height,
            })
            .collect();
        let mut group_alt: HashMap<Uuid, String> = HashMap::new();
        for img in &images {
            let iid = img.id.unwrap();
            let own = pimgs.iter().find(|i| i.id == iid).and_then(|i| i.alt.clone());
            if own.is_some_and(|a| !a.is_empty()) {
                continue;
            }
            let owners: Vec<&VarRow> =
                pvars.iter().filter(|v| lists.get(&v.id).is_some_and(|l| l.contains(&iid))).collect();
            let opts: Vec<&Vec<String>> = owners.iter().map(|v| values_of(v)).collect();
            if let Some(first) = opts.first() {
                let shared = first
                    .iter()
                    .enumerate()
                    .find(|(i, value)| opts.iter().all(|o| o.get(*i) == Some(*value)))
                    .map(|(_, v)| v.clone());
                if let Some(s) = shared.filter(|s| !s.is_empty()) {
                    group_alt.insert(iid, s);
                }
            }
        }
        for img in images.iter_mut() {
            if let Some(a) = group_alt.get(&img.id.unwrap()) {
                img.alt = a.clone();
            }
        }
        let image_by: HashMap<Uuid, &Image> = images.iter().map(|i| (i.id.unwrap(), i)).collect();

        let variants: Vec<Variant> = pvars
            .iter()
            .map(|v| {
                let qty = if v.track {
                    (v.on_hand.unwrap_or(0) as i64 - v.reserved.unwrap_or(0) as i64).max(0)
                } else {
                    999
                };
                let base = campaign || preorder_enabled;
                let ov = v.preorder_override.as_ref().filter(|o| !o.is_null());
                let preorder = match ov {
                    None => base,
                    Some(o) => base && o.get("enabled") != Some(&Value::Bool(false)),
                };
                let image = if v.image_url.as_deref().is_some_and(|u| !u.is_empty()) {
                    Some(match v.media_id.and_then(|m| image_by.get(&m)) {
                        Some(i) => (*i).clone(),
                        None => Image {
                            id: v.media_id,
                            url: v.image_url.clone().unwrap(),
                            alt: title.clone(),
                            width: None,
                            height: None,
                        },
                    })
                } else {
                    None
                };
                Variant {
                    id: v.id,
                    title: v.title.clone(),
                    price: v.price.unwrap_or(0) as i64,
                    compare_at: match (v.price, v.mrp) {
                        (Some(p), Some(m)) if m > p => Some(m as i64),
                        _ => None,
                    },
                    available: v.price.is_some() && (qty > 0 || preorder),
                    inventory_quantity: qty,
                    preorder,
                    sku: v.sku.clone(),
                    barcode: v.barcode.clone(),
                    weight: v.weight,
                    options: values_of(v).clone(),
                    image,
                }
            })
            .collect();
        let options: Vec<Opt> = opt_names
            .iter()
            .map(|name| Opt {
                name: name.clone(),
                values: opt_map[name].iter().filter(|v| shown(v)).cloned().collect(),
            })
            .filter(|o| !o.values.is_empty())
            .collect();
        out.push(Loaded {
            p: Product {
                id: *id,
                handle: row.get(1),
                title,
                description_html: rich_text_html(row.get::<_, Option<Value>>(3).as_ref()),
                vendor: row.get::<_, Option<String>>(4).unwrap_or_default(),
                kind: row.get::<_, Option<String>>(5).unwrap_or_default(),
                tags: row.get::<_, Option<Vec<String>>>(6).unwrap_or_default(),
                images,
                options,
                created_at: created,
                updated_at: updated.get(id).copied().unwrap_or(created),
            },
            variants,
        });
    }
    Ok(out)
}

/// withDates: the listing rows' products, each with its row's updated_at.
async fn with_dates(tx: &Tx, rows: Vec<tokio_postgres::Row>) -> Result<Vec<Loaded>, AnyErr> {
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let updated: HashMap<Uuid, DateTime<Utc>> = rows.iter().map(|r| (r.get(0), r.get(1))).collect();
    load_products(tx, &ids, &updated).await
}

const Q_FEED_PAGE: &str = "select id, updated_at from product where status = 'active' and is_system_test = false \
  order by created_at desc, id asc limit $1 offset $2";
const Q_FEED_PRODUCT: &str = "select id, updated_at from product \
  where handle = $1 and status = 'active' and is_system_test = false";
const Q_COLLECTION_BY_HANDLE: &str = "select id from collection where handle = $1 and status = 'active'";
const Q_COLLECTION_PAGE: &str = "select p.id, p.updated_at from collection_product cp \
  inner join product p on p.id = cp.product_id \
  where cp.collection_id = $1 and p.status = 'active' and p.is_system_test = false \
  order by cp.position asc, p.id asc limit $2 offset $3";

pub async fn feed_products(tx: &Tx, limit: i64, page: i64) -> Result<Vec<Loaded>, AnyErr> {
    let offset = (page - 1) * limit;
    let rows = tx.query(Q_FEED_PAGE, &[&limit, &offset]).await?;
    with_dates(tx, rows).await
}

pub async fn feed_collection_products(
    tx: &Tx,
    handle: &str,
    limit: i64,
    page: i64,
) -> Result<Option<Vec<Loaded>>, AnyErr> {
    if handle == "all" {
        return Ok(Some(feed_products(tx, limit, page).await?));
    }
    let found = tx.query(Q_COLLECTION_BY_HANDLE, &[&handle]).await?;
    let Some(c) = found.first() else { return Ok(None) };
    let cid: Uuid = c.get(0);
    let offset = (page - 1) * limit;
    let rows = tx.query(Q_COLLECTION_PAGE, &[&cid, &limit, &offset]).await?;
    Ok(Some(with_dates(tx, rows).await?))
}

pub async fn feed_product(tx: &Tx, handle: &str) -> Result<Option<Loaded>, AnyErr> {
    let rows = tx.query(Q_FEED_PRODUCT, &[&handle]).await?;
    Ok(with_dates(tx, rows).await?.into_iter().next())
}

// ---- feedCollections ----
pub struct CollImage {
    pub url: String,
    pub alt: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

pub struct Collection {
    pub id: Uuid,
    pub handle: String,
    pub title: String,
    pub description_html: String,
    pub updated_at: DateTime<Utc>,
    pub image: Option<CollImage>,
    pub products_count: i64,
}

/// activeCollectionRows (each count only what the request's catalog sells, `soldInRequestCatalog`)
/// joined with each collection's updated_at, first 250.
const Q_COLLECTIONS: &str = "select c.id, c.handle, c.title, c.description, m.url, m.alt, m.width, m.height, \
  coalesce(counts.n, 0)::bigint, c.updated_at \
  from collection c \
  left join media m on m.id = c.image_media_id \
  left join (select cp.collection_id, count(*) as n from collection_product cp \
             inner join product p on p.id = cp.product_id \
             where p.status = 'active' and (nullif(current_setting('app.catalog_id', true), '') is null or p.id in ( \
              select kp.product_id from catalog_product kp where kp.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid \
              union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
              where cc.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid)) \
             group by cp.collection_id) counts on counts.collection_id = c.id \
  where c.status = 'active' order by c.title asc limit 250";

pub async fn feed_collections(tx: &Tx) -> Result<Vec<Collection>, AnyErr> {
    let rows = tx.query(Q_COLLECTIONS, &[]).await?;
    Ok(rows
        .iter()
        .map(|r| {
            let title: String = r.get(2);
            let url: Option<String> = r.get(4);
            let image = url.filter(|u| !u.is_empty()).map(|url| CollImage {
                url,
                alt: r.get::<_, Option<String>>(5).unwrap_or_else(|| title.clone()),
                width: r.get(6),
                height: r.get(7),
            });
            Collection {
                id: r.get(0),
                handle: r.get(1),
                description_html: rich_text_html(r.get::<_, Option<Value>>(3).as_ref()),
                title,
                updated_at: r.get(9),
                image,
                products_count: r.get(8),
            }
        })
        .collect())
}
