//! `listCardProducts` (storefront lib/catalog.ts) for the product cards of a Blocks theme page:
//! only the given handles, in that order (a handle given twice gives its product twice), active
//! and in the request's catalog; each with its card price (`cardPrices`), summed stock,
//! pre-order state (`cardPreorder`, `preorderSwitchedOn`, `isLaunched`, its campaign from
//! `storefrontCampaigns`), review stars (`cardRatings`), colour swatches (`cardSwatches`) and its
//! first `pictures` pictures.
//!
//! **How many pictures.** The collection route asks `listCardProducts` for the usual
//! `CARD_PICTURES` (2). `renderTemplate` then calls `withCardPictures` (lib/browse-card-pictures.ts):
//! when the page's visible template asks for more (`picturesWanted`: the largest `pictures` of a
//! Card image with Scrub on, at most 6, read through every `content` slot), it loads the cards
//! again with that many and swaps in their pictures. So the count is
//! `pictures_wanted(<visible template sections>)`, which is 4 for the live Waimers collection
//! template (Card image: scrub, pictures 4). Pass that; `COLLECTION_PICTURES` is the route's own
//! count, right only for a template that asks for no more.
use super::{CardProduct, Media};
use crate::pages::data::db::{sold_in_catalog, Tx};
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::Value as Json;
use std::collections::HashMap;
use uuid::Uuid;

/// `CARD_PICTURES`: what the collection route loads before the template is known.
pub const COLLECTION_PICTURES: i64 = 2;

/// `picturesWanted` (blocks-theme-card-tree.ts): the pictures the cards in these blocks need.
pub fn pictures_wanted(blocks: &Json) -> i64 {
    let Some(items) = blocks.as_array() else { return 2 };
    items.iter().fold(2, |most, item| {
        let props = item.get("props");
        let scrubs = item.get("type").and_then(Json::as_str) == Some("BlocksCardImage") && props.and_then(|p| p.get("scrub")) == Some(&Json::Bool(true));
        let own = if scrubs { js_number(props.and_then(|p| p.get("pictures"))) } else { 2.0 };
        // `Math.min(6, own || 2)`: NaN and 0 are falsy.
        let own = if own.is_nan() || own == 0.0 { 2.0 } else { own };
        let own = own.min(6.0);
        let inner = pictures_wanted(props.and_then(|p| p.get("content")).unwrap_or(&Json::Null)) as f64;
        // `Math.max` of whole and fractional counts; a fraction (e.g. 3.5) stays one in JS, and
        // `position < 3.5` keeps 4 pictures, as `ceil` does here.
        most.max(own.max(inner).ceil() as i64)
    })
}

/// `Number(v)` for a saved setting.
fn js_number(v: Option<&Json>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Json::Null) => 0.0,
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Json::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse().unwrap_or(f64::NAN)
            }
        }
        Some(_) => f64::NAN,
    }
}

/// A campaign that sells on the online store now (`campaignApplies` with no market).
pub(super) struct Campaign {
    pub(super) limit: Option<i64>,
    /// `content.buttonText`, trimmed; None when blank.
    pub(super) button: Option<String>,
}

/// The product's own pre-order settings, as `resolvePreorderSettings` reads them.
pub(super) struct Own {
    pub(super) enabled: bool,
    pub(super) limit: Option<i64>,
    pub(super) button: String,
    pub(super) keeps: Vec<String>,
}

/// What a card needs of `resolvePreorderSettings`: on, limit, button text.
struct Settings {
    enabled: bool,
    limit: Option<i64>,
    button: String,
}

fn settings(own: &Own, campaign: Option<&Campaign>, over: Option<&Json>) -> Settings {
    let keeps = |f: &str| own.keeps.iter().any(|k| k == f);
    let base = match campaign {
        Some(c) => Settings {
            enabled: true,
            limit: if keeps("limit") { own.limit } else { c.limit },
            button: match &c.button {
                Some(b) if !keeps("button") => b.clone(),
                _ => own.button.clone(),
            },
        },
        None => Settings { enabled: own.enabled, limit: own.limit, button: own.button.clone() },
    };
    // `if (!override) return base`: null or missing.
    let Some(o) = over.filter(|o| !o.is_null()) else { return base };
    Settings {
        enabled: base.enabled && o.get("enabled") != Some(&Json::Bool(false)),
        limit: o.get("limit").and_then(Json::as_f64).map(|f| f as i64).or(base.limit),
        button: o.get("buttonLabel").and_then(Json::as_str).map(String::from).unwrap_or(base.button),
    }
}

pub(super) struct Variant {
    pub(super) id: String,
    pub(super) price: Option<i64>,
    pub(super) mrp: Option<i64>,
    pub(super) on_hand: Option<i64>,
    pub(super) reserved: Option<i64>,
    pub(super) track: bool,
    pub(super) over: Option<Json>,
}

impl Variant {
    /// `availableFor`.
    pub(super) fn available(&self) -> i64 {
        if !self.track {
            return 999;
        }
        (self.on_hand.unwrap_or(0) - self.reserved.unwrap_or(0)).max(0)
    }
}

/// `purchasableFor`.
pub(super) fn purchasable(own: &Own, campaign: Option<&Campaign>, v: &Variant, launched: bool) -> bool {
    if !launched {
        return false;
    }
    if v.available() > 0 {
        return true;
    }
    let s = settings(own, campaign, v.over.as_ref());
    if !s.enabled {
        return false;
    }
    match s.limit {
        None => true,
        Some(l) => (v.reserved.unwrap_or(0) - v.on_hand.unwrap_or(0)).max(0) < l,
    }
}

/// `Date.prototype.toISOString`.
fn iso(t: DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// A campaign row as the shop's pages read it: None unless `campaignApplies` (active, on the online
/// store; the market is left out, as pages are cached per store).
pub(super) fn campaign_from(status: &str, channels: &[String], limit: Option<i64>, content: Option<&Json>) -> Option<Campaign> {
    if status != "active" || !channels.iter().any(|c| c == "online_store") {
        return None;
    }
    let button = content
        .and_then(|c| c.get("buttonText"))
        .and_then(Json::as_str)
        .map(super::super::main_product::html::js_trim)
        .filter(|t| !t.is_empty())
        .map(String::from);
    Some(Campaign { limit, button })
}

/// `storefrontCampaigns`: these pre-order campaigns that sell on the online store now, by id.
pub(super) async fn storefront_campaigns(tx: &Tx<'_>, campaign_ids: &[Uuid]) -> Result<HashMap<Uuid, Campaign>, AnyErr> {
    let mut campaigns: HashMap<Uuid, Campaign> = HashMap::new();
    if campaign_ids.is_empty() {
        return Ok(campaigns);
    }
    for r in tx.query("select id, status, channels, \"limit\", content from preorder_campaign where id = any($1)", &[&campaign_ids]).await? {
        let channels: Vec<String> = r.get(2);
        let content: Option<Json> = r.get(4);
        if let Some(c) = campaign_from(&r.get::<_, String>(1), &channels, r.get::<_, Option<i32>>(3).map(i64::from), content.as_ref()) {
            campaigns.insert(r.get(0), c);
        }
    }
    Ok(campaigns)
}

pub async fn load(tx: &Tx<'_>, handles: &[String], pictures: i64) -> Result<Vec<CardProduct>, AnyErr> {
    if handles.is_empty() {
        return Ok(vec![]);
    }
    let sql = format!(
        "select p.id, p.handle, p.title, p.vendor, p.product_type, p.launch_at, p.preorder_enabled, p.preorder_limit, \
         p.preorder_own, p.preorder_campaign_id, p.preorder_button_label, p.created_at \
         from product p where p.status = 'active' and {} and p.handle = any($1) order by p.title asc",
        sold_in_catalog("p.id")
    );
    let found = tx.query(&sql, &[&handles]).await?;
    // `handles.flatMap((h) => found.filter((p) => p.handle === h))`.
    let rows: Vec<&tokio_postgres::Row> = handles.iter().flat_map(|h| found.iter().filter(move |r| r.get::<_, String>(1) == *h)).collect();
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();

    let vrows = tx
        .query(
            "select v.id, v.product_id, v.price_paise, v.mrp_paise, ss.on_hand, ss.reserved, v.track_inventory, v.preorder_override \
             from variant v \
             left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved from inventory_level where fulfils_online = true group by variant_id) ss \
               on ss.variant_id = v.id \
             where v.product_id = any($1) and v.archived_at is null and v.hidden_on_store = false",
            &[&ids],
        )
        .await?;
    let mut variants: HashMap<Uuid, Vec<Variant>> = HashMap::new();
    for r in &vrows {
        let pid: Uuid = r.get(1);
        variants.entry(pid).or_default().push(Variant {
            id: r.get::<_, Uuid>(0).to_string(),
            price: r.get::<_, Option<i32>>(2).map(i64::from),
            mrp: r.get::<_, Option<i32>>(3).map(i64::from),
            on_hand: r.get::<_, Option<i32>>(4).map(i64::from),
            reserved: r.get::<_, Option<i32>>(5).map(i64::from),
            track: r.get(6),
            over: r.get(7),
        });
    }

    let position_below = i32::try_from(pictures.clamp(0, i64::from(i32::MAX))).unwrap_or(2);
    let irows = tx
        .query(
            "select pm.product_id, m.url, m.alt, m.variants, m.thumbhash, m.width from product_media pm \
             inner join media m on m.id = pm.media_id \
             where pm.product_id = any($1) and pm.position < $2 order by pm.position asc",
            &[&ids, &position_below],
        )
        .await?;
    let mut images: HashMap<Uuid, Vec<Media>> = HashMap::new();
    for r in &irows {
        let pid: Uuid = r.get(0);
        images.entry(pid).or_default().push(Media {
            url: r.get(1),
            alt: r.get(2),
            variants: r.get::<_, Option<Json>>(3).filter(|v| !v.is_null()),
            thumbhash: r.get(4),
            width: r.get::<_, Option<i32>>(5).map(f64::from),
        });
    }

    let ratings: HashMap<Uuid, (f64, i64)> = tx
        .query(
            "select product_id, avg(rating)::float, count(*)::int from review \
             where product_id = any($1) and status = 'published' group by product_id",
            &[&ids],
        )
        .await?
        .iter()
        .filter_map(|r| {
            let pid: Option<Uuid> = r.get(0);
            let avg: Option<f64> = r.get(1);
            Some((pid?, (avg.unwrap_or(0.0), i64::from(r.get::<_, i32>(2)))))
        })
        .collect();

    let mut swatches: HashMap<Uuid, Vec<String>> = HashMap::new();
    for r in tx
        .query(
            "select po.product_id, pov.value from product_option_value pov \
             inner join product_option po on po.id = pov.option_id \
             where po.product_id = any($1) and lower(po.name) ~ '^(colou?r|colours?|colors?|rang|shade)$' \
             order by po.position asc, pov.position asc",
            &[&ids],
        )
        .await?
    {
        swatches.entry(r.get(0)).or_default().push(r.get(1));
    }

    let campaign_ids: Vec<Uuid> = {
        let mut v: Vec<Uuid> = rows.iter().filter_map(|r| r.get::<_, Option<Uuid>>(9)).collect();
        v.sort();
        v.dedup();
        v
    };
    let campaigns = storefront_campaigns(tx, &campaign_ids).await?;

    let now = Utc::now();
    let mut out = Vec::with_capacity(rows.len());
    for p in rows {
        let id: Uuid = p.get(0);
        let launch_at: Option<DateTime<Utc>> = p.get(5);
        let launched = launch_at.is_none_or(|t| now >= t);
        let own = Own {
            enabled: p.get(6),
            limit: p.get::<_, Option<i32>>(7).map(i64::from),
            keeps: p.get(8),
            button: p.get(10),
        };
        let campaign = p.get::<_, Option<Uuid>>(9).and_then(|c| campaigns.get(&c));
        let empty = Vec::new();
        let vs = variants.get(&id).unwrap_or(&empty);

        // `cardPrices`: the cheapest variant that sells today, else the cheapest priced one.
        let priced: Vec<&Variant> = vs.iter().filter(|v| v.price.is_some()).collect();
        let selling: Vec<&Variant> = priced.iter().copied().filter(|v| purchasable(&own, campaign, v, launched)).collect();
        let shown = if selling.is_empty() { &priced } else { &selling };
        let mut cheapest: Option<&Variant> = None;
        for v in shown {
            if cheapest.is_none_or(|b| v.price < b.price) {
                cheapest = Some(v);
            }
        }
        let price_paise = cheapest.and_then(|v| v.price);
        let mrp_paise = cheapest.and_then(|v| v.mrp);
        let variant_prices = (priced.len() > 1).then(|| shown.iter().filter_map(|v| v.price.map(|pr| (v.id.clone(), pr))).collect());

        // `cardPreorder`.
        let preorder = if vs.iter().any(|v| v.available() > 0) {
            None
        } else {
            vs.iter().find(|v| purchasable(&own, campaign, v, launched)).map(|v| settings(&own, campaign, v.over.as_ref()).button)
        };

        out.push(CardProduct {
            id: id.to_string(),
            handle: p.get(1),
            title: p.get(2),
            vendor: p.get(3),
            product_type: p.get(4),
            price_paise,
            mrp_paise,
            available: vs.iter().map(Variant::available).sum(),
            images: images.get(&id).cloned().unwrap_or_default(),
            quick_add_variant_id: if vs.len() == 1 && price_paise.is_some() { vs.first().map(|v| v.id.clone()) } else { None },
            variant_prices,
            preorder,
            preorder_on: settings(&own, campaign, None).enabled,
            coming_soon: !launched,
            rating: ratings.get(&id).copied(),
            created_at: Some(iso(p.get(11))),
            swatches: swatches.get(&id).cloned(),
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pictures_wanted_reads_scrubbing_images() {
        let tree = json!([{ "type": "BlocksProductCard", "props": { "content": [
            { "type": "BlocksCardImage", "props": { "scrub": true, "pictures": 4 } },
            { "type": "BlocksGroup", "props": { "content": [] } }
        ] } }]);
        assert_eq!(pictures_wanted(&tree), 4);
        assert_eq!(pictures_wanted(&json!([{ "type": "BlocksCardImage", "props": { "scrub": false, "pictures": 6 } }])), 2);
        assert_eq!(pictures_wanted(&json!([{ "type": "BlocksCardImage", "props": { "scrub": true, "pictures": 9 } }])), 6);
        assert_eq!(pictures_wanted(&json!([{ "type": "BlocksCardImage", "props": { "scrub": true } }])), 2);
        assert_eq!(pictures_wanted(&json!(null)), 2);
    }

    #[test]
    fn preorder_settings_follow_campaign_and_override() {
        let own = Own { enabled: false, limit: Some(5), button: "Pre-order".into(), keeps: vec![] };
        let c = Campaign { limit: None, button: Some("Reserve".into()) };
        let s = settings(&own, Some(&c), None);
        assert!(s.enabled);
        assert_eq!((s.limit, s.button.as_str()), (None, "Reserve"));
        let s = settings(&own, Some(&c), Some(&json!({ "enabled": false, "limit": null, "buttonLabel": "Mine" })));
        assert!(!s.enabled);
        assert_eq!(s.button, "Mine");
        let keep = Own { keeps: vec!["button".into(), "limit".into()], ..own };
        let s = settings(&keep, Some(&c), None);
        assert_eq!((s.limit, s.button.as_str()), (Some(5), "Pre-order"));
    }
}
