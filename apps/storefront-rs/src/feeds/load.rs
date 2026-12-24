//! The feed's products: lib/product-feed/respond.ts allProducts() over feedProducts (newest first,
//! 250 a page, up to 5000) and the fields of loadProducts (packages/core/src/theme-import/
//! product-data.ts) the feed rows read. Same SQL and rules as products.rs (/products.json).
use crate::seo::SET_STORE;
use crate::AnyErr;
use deadpool_postgres::Pool;
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

const PAGE_SIZE: i64 = 250;
const MAX_PRODUCTS: i64 = 5000;

pub(crate) struct FeedVariant {
    pub id: Uuid,
    pub title: String,
    /// `price ?? 0` in paise.
    pub price: i64,
    pub mrp: Option<i64>,
    pub priced: bool,
    pub sku: Option<String>,
    pub available: bool,
    /// `v.image?.url`: the variant's media url when it has one.
    pub image_url: Option<String>,
}

pub(crate) struct FeedProduct {
    pub id: Uuid,
    pub handle: String,
    pub title: String,
    pub vendor: String,
    /// `p.images[0]?.url`: the first image-type media.
    pub first_image: Option<String>,
    pub variants: Vec<FeedVariant>,
}

const Q_STORE_NAME: &str = "select name from store where id = $1";
const Q_PAGE: &str = "select id from product where status = 'active' and is_system_test = false \
  order by created_at desc, id asc limit $1 offset $2";
const Q_FOUND: &str = "select p.id, p.handle, p.title, p.vendor, p.preorder_enabled, c.status, c.channels, \
  (nullif(current_setting('app.catalog_id', true), '') is null or p.id in ( \
     select cp.product_id from catalog_product cp where cp.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid \
     union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
     where cc.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid)) as sold_here \
  from product p left join preorder_campaign c on c.id = p.preorder_campaign_id \
  where p.id = any($1) and p.status = 'active'";
const Q_VARIANTS: &str = "select v.id, v.product_id, v.title, v.price_paise, v.mrp_paise, v.sku, \
  v.track_inventory, ss.on_hand, ss.reserved, m.url, v.preorder_override \
  from variant v \
  left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
             from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
  left join media m on m.id = v.media_id \
  where v.product_id = any($1) and v.archived_at is null and v.hidden_on_store = false \
  order by v.position asc";
const Q_IMAGES: &str = "select pm.product_id, m.url, m.content_type \
  from product_media pm inner join media m on m.id = pm.media_id \
  where pm.product_id = any($1) order by pm.position asc";

type P<'a> = [&'a (dyn tokio_postgres::types::ToSql + Sync)];

/// The store's name and every feed product, read in one transaction like `storeRead`.
pub(crate) async fn load(pool: &Pool, store: Uuid) -> Result<(String, Vec<FeedProduct>), AnyErr> {
    let c = pool.get().await?;
    let set = c.prepare_cached(SET_STORE).await?;
    let q_name = c.prepare_cached(Q_STORE_NAME).await?;
    let q_page = c.prepare_cached(Q_PAGE).await?;
    let q_found = c.prepare_cached(Q_FOUND).await?;
    let q_vars = c.prepare_cached(Q_VARIANTS).await?;
    let q_imgs = c.prepare_cached(Q_IMAGES).await?;
    let sid = store.to_string();
    let cat = crate::market::catalog_setting();
    let p_set: &P = &[&sid, &cat];
    let p_store: &P = &[&store];
    let result: Result<(String, Vec<FeedProduct>), tokio_postgres::Error> = async {
        let (_, _, name_rows) = tokio::try_join!(
            c.batch_execute("begin"),
            c.query(&set, p_set),
            c.query(&q_name, p_store),
        )?;
        let name: String = name_rows.first().map(|r| r.get(0)).unwrap_or_default();
        let mut out = Vec::new();
        let pages = (MAX_PRODUCTS + PAGE_SIZE - 1) / PAGE_SIZE;
        for page in 1..=pages {
            let offset = (page - 1) * PAGE_SIZE;
            let p_page: &P = &[&PAGE_SIZE, &offset];
            let rows = c.query(&q_page, p_page).await?;
            let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
            let batch = if ids.is_empty() {
                Vec::new()
            } else {
                let p_ids: &P = &[&ids];
                let (found, vars, imgs) = tokio::try_join!(
                    c.query(&q_found, p_ids),
                    c.query(&q_vars, p_ids),
                    c.query(&q_imgs, p_ids),
                )?;
                shape(&ids, &found, &vars, &imgs)
            };
            let n = batch.len() as i64;
            out.extend(batch);
            if n < PAGE_SIZE {
                break;
            }
        }
        Ok((name, out))
    }
    .await;
    match result {
        Ok(v) => {
            c.batch_execute("commit").await?;
            Ok(v)
        }
        Err(e) => {
            let _ = c.batch_execute("rollback").await;
            Err(e.into())
        }
    }
}

fn shape(
    ids: &[Uuid],
    found: &[tokio_postgres::Row],
    vars: &[tokio_postgres::Row],
    imgs: &[tokio_postgres::Row],
) -> Vec<FeedProduct> {
    let found_by: HashMap<Uuid, &tokio_postgres::Row> = found.iter().map(|r| (r.get(0), r)).collect();
    let mut vars_of: HashMap<Uuid, Vec<&tokio_postgres::Row>> = HashMap::new();
    for r in vars {
        vars_of.entry(r.get(1)).or_default().push(r);
    }
    let mut first_img: HashMap<Uuid, String> = HashMap::new();
    for r in imgs {
        let ct: Option<String> = r.get(2);
        if !ct.as_deref().unwrap_or("image/").starts_with("image/") {
            continue;
        }
        first_img.entry(r.get(0)).or_insert_with(|| r.get(1));
    }
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        let Some(p) = found_by.get(id) else { continue };
        // A market catalog's left-out products are dropped (keepUnsold off).
        if !p.get::<_, bool>(7) {
            continue;
        }
        let preorder_enabled: bool = p.get(4);
        let c_status: Option<String> = p.get(5);
        let c_channels: Option<Vec<String>> = p.get(6);
        let campaign = c_status.as_deref() == Some("active")
            && c_channels.as_ref().is_some_and(|ch| ch.iter().any(|x| x == "online_store"));
        let variants = vars_of
            .get(id)
            .map(|vs| vs.as_slice())
            .unwrap_or(&[])
            .iter()
            .map(|r| {
                let price: Option<i32> = r.get(3);
                let mrp: Option<i32> = r.get(4);
                let track: bool = r.get(6);
                let on_hand: Option<i32> = r.get(7);
                let reserved: Option<i32> = r.get(8);
                let url: Option<String> = r.get(9);
                let ov: Option<Value> = r.get(10);
                let qty = if track {
                    (on_hand.unwrap_or(0) as i64 - reserved.unwrap_or(0) as i64).max(0)
                } else {
                    999
                };
                let base = campaign || preorder_enabled;
                let preorder = match ov.as_ref().filter(|o| !o.is_null()) {
                    None => base,
                    Some(o) => base && o.get("enabled") != Some(&Value::Bool(false)),
                };
                FeedVariant {
                    id: r.get(0),
                    title: r.get(2),
                    price: price.unwrap_or(0) as i64,
                    mrp: mrp.map(|m| m as i64),
                    priced: price.is_some(),
                    sku: r.get(5),
                    available: price.is_some() && (qty > 0 || preorder),
                    image_url: url.filter(|u| !u.is_empty()),
                }
            })
            .collect();
        out.push(FeedProduct {
            id: *id,
            handle: p.get(1),
            title: p.get(2),
            vendor: p.get::<_, Option<String>>(3).unwrap_or_default(),
            first_image: first_img.get(id).cloned(),
            variants,
        });
    }
    out
}
