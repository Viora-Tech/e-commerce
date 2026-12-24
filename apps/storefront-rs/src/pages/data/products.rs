//! Products and collections for imported themes: ports of core theme-import/product-data.ts
//! (`loadProducts`, `productsByHandles`, `collectionMembers`, `activeCollectionRows`).
use super::db::{sold_in_catalog, Params, Tx};
use super::model::{CollectionData, ImageData, ProductData, VariantData};
use super::pricing::{priced_variant, MarketPricing};
use super::AnyErr;
use crate::rich::rich_text_html;
use chrono::{DateTime, Utc};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use uuid::Uuid;

fn q_found() -> &'static str {
    static Q: OnceLock<String> = OnceLock::new();
    Q.get_or_init(|| {
        format!(
            "select p.id, p.handle, p.title, p.description, p.vendor, p.product_type, p.tags, \
             p.created_at, p.preorder_enabled, c.status, c.channels, {} as sold_here \
             from product p left join preorder_campaign c on c.id = p.preorder_campaign_id \
             where p.id = any($1) and p.status = 'active'",
            sold_in_catalog("p.id")
        )
    })
}
const Q_VARIANTS: &str = "select v.id, v.product_id, v.title, v.price_paise, v.mrp_paise, v.sku, v.weight_grams, \
  v.track_inventory, ss.on_hand, ss.reserved, v.media_id, m.url, v.preorder_override, v.barcode, m.variants \
  from variant v \
  left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
             from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
  left join media m on m.id = v.media_id \
  where v.product_id = any($1) and v.archived_at is null and v.hidden_on_store = false \
  order by v.position asc";
const Q_IMAGES: &str = "select pm.product_id, m.id, m.url, m.alt, m.width, m.height, m.content_type, m.variants \
  from product_media pm inner join media m on m.id = pm.media_id \
  where pm.product_id = any($1) order by pm.position asc";
const Q_OPTIONS: &str = "select po.product_id, po.name, pov.value \
  from product_option po left join product_option_value pov on pov.option_id = po.id \
  where po.product_id = any($1) order by po.position asc, pov.position asc";
const Q_MEMBERSHIPS: &str = "select cp.product_id, c.handle from collection_product cp \
  inner join collection c on c.id = cp.collection_id \
  where cp.product_id = any($1) and c.status = 'active' order by c.title asc";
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
    image_variants: Option<Value>,
}

struct ImgRow {
    id: Uuid,
    url: String,
    alt: Option<String>,
    width: Option<i32>,
    height: Option<i32>,
    content_type: Option<String>,
    variants: Option<Value>,
}

/// `loadProducts(tx, ids, pricing, { keepUnsold })`: products in the order given; drafts and
/// unknown ids left out, and products the market's catalog leaves out dropped (or, with
/// `keep_unsold`, kept with nothing for sale).
pub async fn load_products(
    tx: &Tx<'_>,
    ids: &[Uuid],
    pricing: Option<&MarketPricing>,
    keep_unsold: bool,
) -> Result<Vec<ProductData>, AnyErr> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let ids_v: Vec<Uuid> = ids.to_vec();
    let p: &Params = &[&ids_v];
    // Independent reads, sent together (pipelined on the connection).
    let q = q_found();
    let (found, vars, imgs, opts, members) = tokio::try_join!(
        tx.query(q, p),
        tx.query(Q_VARIANTS, p),
        tx.query(Q_IMAGES, p),
        tx.query(Q_OPTIONS, p),
        tx.query(Q_MEMBERSHIPS, p),
    )?;
    let var_ids: Vec<Uuid> = vars.iter().map(|r| r.get(0)).collect();
    let (vm, vals) = if var_ids.is_empty() {
        (vec![], vec![])
    } else {
        let pv: &Params = &[&var_ids];
        tokio::try_join!(tx.query(Q_VARIANT_MEDIA, pv), tx.query(Q_VALUES, pv))?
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
                image_variants: r.get(14),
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
                variants: r.get(7),
            },
        )
    }));
    let opts_of = group(opts.iter().map(|r| (r.get::<_, Uuid>(0), (r.get::<_, String>(1), r.get::<_, Option<String>>(2)))));
    let members_of = group(members.iter().map(|r| (r.get::<_, Uuid>(0), r.get::<_, String>(1))));
    let vm_of = group(vm.iter().map(|r| (r.get::<_, Uuid>(0), r.get::<_, Uuid>(1))));
    let vals_of = group(vals.iter().map(|r| (r.get::<_, Uuid>(0), r.get::<_, String>(1))));
    let found_by: HashMap<Uuid, &tokio_postgres::Row> = found.iter().map(|r| (r.get(0), r)).collect();

    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        let Some(row) = found_by.get(id) else { continue };
        let sold_here: bool = row.get(11);
        if !sold_here && !keep_unsold {
            continue;
        }
        let unsold = !sold_here;
        let title: String = row.get(2);
        let created: DateTime<Utc> = row.get(7);
        let preorder_enabled: bool = row.get(8);
        let c_status: Option<String> = row.get(9);
        let c_channels: Option<Vec<String>> = row.get(10);
        let campaign = c_status.as_deref() == Some("active")
            && c_channels.as_ref().is_some_and(|ch| ch.iter().any(|x| x == "online_store"));
        let product_preorder = campaign || preorder_enabled;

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
        let mut images: Vec<(Uuid, ImageData)> = pimgs
            .iter()
            .filter(|i| i.content_type.as_deref().unwrap_or("image/").starts_with("image/"))
            .map(|i| {
                (
                    i.id,
                    ImageData {
                        id: Some(i.id.to_string()),
                        url: i.url.clone(),
                        alt: Some(i.alt.clone().unwrap_or_else(|| title.clone())),
                        width: i.width.map(i64::from),
                        height: i.height.map(i64::from),
                        variants: i.variants.clone(),
                    },
                )
            })
            .collect();
        let mut group_alt: HashMap<Uuid, String> = HashMap::new();
        for (iid, _) in &images {
            let own = pimgs.iter().find(|i| i.id == *iid).and_then(|i| i.alt.clone());
            if own.is_some_and(|a| !a.is_empty()) {
                continue;
            }
            let owners: Vec<&VarRow> =
                pvars.iter().filter(|v| lists.get(&v.id).is_some_and(|l| l.contains(iid))).collect();
            let opts: Vec<&Vec<String>> = owners.iter().map(|v| values_of(v)).collect();
            if let Some(first) = opts.first() {
                let shared = first
                    .iter()
                    .enumerate()
                    .find(|(i, value)| opts.iter().all(|o| o.get(*i) == Some(*value)))
                    .map(|(_, v)| v.clone());
                if let Some(s) = shared.filter(|s| !s.is_empty()) {
                    group_alt.insert(*iid, s);
                }
            }
        }
        for (iid, img) in images.iter_mut() {
            if let Some(a) = group_alt.get(iid) {
                img.alt = Some(a.clone());
            }
        }
        let image_by: HashMap<Uuid, &ImageData> = images.iter().map(|(i, d)| (*i, d)).collect();

        let variants: Vec<VariantData> = pvars
            .iter()
            .map(|v| {
                let qty = if v.track {
                    (v.on_hand.unwrap_or(0) as i64 - v.reserved.unwrap_or(0) as i64).max(0)
                } else {
                    999
                };
                let ov = v.preorder_override.as_ref().filter(|o| !o.is_null());
                let preorder = match ov {
                    None => product_preorder,
                    Some(o) => product_preorder && o.get("enabled") != Some(&Value::Bool(false)),
                };
                let image = if v.image_url.as_deref().is_some_and(|u| !u.is_empty()) {
                    Some(match v.media_id.and_then(|m| image_by.get(&m)) {
                        Some(i) => (*i).clone(),
                        None => ImageData {
                            id: v.media_id.map(|m| m.to_string()),
                            url: v.image_url.clone().unwrap(),
                            alt: Some(title.clone()),
                            width: None,
                            height: None,
                            variants: v.image_variants.clone(),
                        },
                    })
                } else {
                    None
                };
                let media = lists
                    .get(&v.id)
                    .map(|l| l.iter().filter_map(|m| image_by.get(m).map(|i| (*i).clone())).collect())
                    .unwrap_or_default();
                let price = v.price.unwrap_or(0) as i64;
                let compare = match (v.price, v.mrp) {
                    (Some(p), Some(m)) if m > p => Some(m as i64),
                    _ => None,
                };
                let (price, compare) = match pricing {
                    Some(pr) => priced_variant(price, compare, v.id, pr),
                    None => (price, compare),
                };
                VariantData {
                    id: v.id,
                    title: v.title.clone(),
                    price,
                    compare_at_price: compare,
                    available: !unsold && v.price.is_some() && (qty > 0 || preorder),
                    inventory_quantity: qty,
                    preorder,
                    sku: v.sku.clone(),
                    barcode: v.barcode.clone(),
                    options: values_of(v).clone(),
                    image,
                    media,
                    weight_grams: v.weight.map(i64::from),
                }
            })
            .collect();
        let options: Vec<(String, Vec<String>)> = opt_names
            .iter()
            .map(|name| (name.clone(), opt_map[name].iter().filter(|v| shown(v)).cloned().collect::<Vec<_>>()))
            .filter(|o| !o.1.is_empty())
            .collect();
        out.push(ProductData {
            id: *id,
            handle: row.get(1),
            title,
            description_html: rich_text_html(row.get::<_, Option<Value>>(3).as_ref()),
            vendor: row.get::<_, Option<String>>(4).unwrap_or_default(),
            kind: row.get::<_, Option<String>>(5).unwrap_or_default(),
            tags: row.get::<_, Option<Vec<String>>>(6).unwrap_or_default(),
            images: images.into_iter().map(|(_, d)| d).collect(),
            variants,
            options,
            created_at: created,
            preorder: product_preorder,
            collection_handles: members_of.get(id).cloned().unwrap_or_default(),
        });
    }
    Ok(out)
}

/// `productsByHandles`: active products by handle (market catalog applied), in one load.
pub async fn products_by_handles(
    tx: &Tx<'_>,
    handles: &[String],
    pricing: Option<&MarketPricing>,
) -> Result<HashMap<String, ProductData>, AnyErr> {
    if handles.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = tx
        .query("select id from product where handle = any($1) and status = 'active'", &[&handles])
        .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    Ok(load_products(tx, &ids, pricing, false).await?.into_iter().map(|p| (p.handle.clone(), p)).collect())
}

/// `collectionsProductHandles` (via `collectionMembers`): each collection's product handles,
/// the first `limit` in its own order; `all` is every product A to Z.
pub async fn collections_product_handles(
    tx: &Tx<'_>,
    handles: &[String],
    limit: usize,
) -> Result<HashMap<String, Vec<String>>, AnyErr> {
    let named: Vec<String> = handles.iter().filter(|h| *h != "all").cloned().collect();
    let mut members: HashMap<String, Vec<String>> = HashMap::new();
    if !named.is_empty() {
        let sql = format!(
            "select p.handle, c.handle from collection_product cp \
             inner join collection c on c.id = cp.collection_id \
             inner join product p on p.id = cp.product_id \
             where c.handle = any($1) and p.status = 'active' and {} \
             order by c.handle asc, cp.position asc, p.title asc, p.id asc",
            sold_in_catalog("p.id")
        );
        for r in tx.query(&sql, &[&named]).await? {
            let list = members.entry(r.get(1)).or_default();
            if list.len() < limit {
                list.push(r.get(0));
            }
        }
    }
    if handles.iter().any(|h| h == "all") {
        let sql = format!(
            "select handle from product where status = 'active' and {} order by title asc, id asc limit $1",
            sold_in_catalog("product.id")
        );
        let all: Vec<String> = tx.query(&sql, &[&(limit as i64)]).await?.iter().map(|r| r.get(0)).collect();
        if !all.is_empty() {
            members.insert("all".into(), all);
        }
    }
    Ok(handles.iter().map(|h| (h.clone(), members.get(h).cloned().unwrap_or_default())).collect())
}

/// `activeCollectionRows` mapped as `storeLiquidData`'s collection list: every active
/// collection A to Z, its image and its live product count.
pub async fn collection_list(tx: &Tx<'_>) -> Result<Vec<CollectionData>, AnyErr> {
    let sql = format!(
        "select c.id, c.handle, c.title, c.description, m.url, m.alt, m.width, m.height, m.variants, \
         coalesce(counts.n, 0)::int8 \
         from collection c \
         left join media m on m.id = c.image_media_id \
         left join (select cp.collection_id, count(*) as n from collection_product cp \
                    inner join product p on p.id = cp.product_id \
                    where p.status = 'active' and {} group by cp.collection_id) counts on counts.collection_id = c.id \
         where c.status = 'active' order by c.title asc",
        sold_in_catalog("p.id")
    );
    Ok(tx
        .query(&sql, &[])
        .await?
        .iter()
        .map(|r| {
            let title: String = r.get(2);
            let url: Option<String> = r.get(4);
            CollectionData {
                id: r.get::<_, Uuid>(0).to_string(),
                handle: r.get(1),
                description_html: rich_text_html(r.get::<_, Option<Value>>(3).as_ref()),
                image: url.filter(|u| !u.is_empty()).map(|url| ImageData {
                    url,
                    alt: Some(r.get::<_, Option<String>>(5).unwrap_or_else(|| title.clone())),
                    width: r.get::<_, Option<i32>>(6).map(i64::from),
                    height: r.get::<_, Option<i32>>(7).map(i64::from),
                    id: None,
                    variants: r.get(8),
                }),
                title,
                products_count: r.get(9),
            }
        })
        .collect())
}

/// `collection('all')`: Shopify's made-up collection of every product.
pub async fn all_collection(tx: &Tx<'_>) -> Result<CollectionData, AnyErr> {
    let sql = format!("select count(*) from product where status = 'active' and {}", sold_in_catalog("product.id"));
    let n: i64 = tx.query(&sql, &[]).await?[0].get(0);
    Ok(CollectionData {
        id: "all".into(),
        handle: "all".into(),
        title: "Products".into(),
        description_html: String::new(),
        image: None,
        products_count: n,
    })
}
