//! What the product page's lower blocks read from the store, worked out as Puck's `resolveData`
//! does before React draws them:
//! - Accessories (`KitAddOns`): `accessoriesFor` (storefront lib/accessories.ts) over the pure
//!   rules of `packages/blocks/src/accessory-rules.ts` (`ruleFor`, `pickAccessories`, `barred`);
//! - a Product grid set to "Closest, in stock only" (`gridProducts` with `source: 'closest'` in
//!   blocks-theme-commerce.tsx → `closestCards` in lib/related-cards.ts: Shopify's related
//!   recommendations, then the cards in that order).
use super::card_data;
use super::CardProduct;
use crate::pages::data::db::{sold_in_catalog, Tx};
use crate::pages::data::listing;
use crate::pages::render::main_product::html::js_trim;
use crate::pages::render::main_product::{ImageCopy, PlainImage};
use crate::pages::render::own::collection as own;
use crate::AnyErr;
use serde_json::Value as Json;
use std::collections::BTreeMap;
use uuid::Uuid;

/// `AccessoryRule`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Rule {
    pub collection: String,
    pub title_has: String,
    pub title_not: String,
    pub also_from: String,
    pub words: String,
}

impl Rule {
    /// A saved row (`rowsOf(props.rules)`): a missing field reads as blank, as `str` would not —
    /// `ruleFor` reads `r.collection` raw, so a non-string field hands back.
    pub fn from_json(v: &Json) -> Option<Rule> {
        let o = v.as_object()?;
        let f = |k: &str| match o.get(k) {
            None | Some(Json::Null) => Some(String::new()),
            Some(Json::String(s)) => Some(s.clone()),
            Some(_) => None,
        };
        Some(Rule { collection: f("collection")?, title_has: f("titleHas")?, title_not: f("titleNot")?, also_from: f("alsoFrom")?, words: f("words")? })
    }
}

/// `AccessoryCandidate`.
#[derive(Clone, Debug, PartialEq)]
pub struct Candidate {
    pub handle: String,
    pub title: String,
    pub in_stock: bool,
}

/// `list(text, by)`: split, each trimmed and lower-cased, blanks dropped.
fn list(text: &str, by: &str) -> Vec<String> {
    text.split(by).map(|w| js_trim(w).to_lowercase()).filter(|w| !w.is_empty()).collect()
}

/// `lower(text)`: lower-cased with a space either side.
fn lower(text: &str) -> String {
    format!(" {} ", text.to_lowercase())
}

fn has_any(title: &str, words: &[String]) -> bool {
    words.iter().any(|w| title.contains(w.as_str()))
}

/// `ruleFor`: the first rule whose collection and title words fit the product.
pub fn rule_for<'a>(rules: &'a [Rule], title: &str, collections: &[String]) -> Option<&'a Rule> {
    let title = lower(title);
    rules.iter().find(|r| {
        let has = list(&r.title_has, ",");
        (r.collection.is_empty() || collections.iter().any(|c| *c == r.collection)) && (has.is_empty() || has_any(&title, &has)) && !has_any(&title, &list(&r.title_not, ","))
    })
}

/// `barred`: titles never offered, one per line ("wraith sleeve | pulsar").
fn barred(never: &str, product_title: &str, accessory: &str) -> bool {
    let title = lower(accessory);
    list(never, "\n").iter().any(|line| {
        let mut parts = line.split('|');
        let words = parts.next().unwrap_or("");
        let only = parts.next().unwrap_or("");
        let limits = list(only, ",");
        if !limits.is_empty() && !has_any(&lower(product_title), &limits) {
            return false;
        }
        let all = list(words, " ");
        !all.is_empty() && all.iter().all(|w| title.contains(w.as_str()))
    })
}

/// `pickAccessories`: the handles to offer, best first, never more than `limit`, never the
/// product itself. `limit` is a JS number (a fraction lets one more in, as `<` does there).
pub fn pick(product_handle: &str, product_title: &str, rule: Option<&Rule>, picks: &[Candidate], also_from: &[Candidate], accessories: &[Candidate], never: &str, limit: f64) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let free = |c: &Candidate, out: &Vec<String>| c.in_stock && c.handle != product_handle && !out.contains(&c.handle);
    for p in picks {
        if free(p, &out) && (out.len() as f64) < limit {
            out.push(p.handle.clone());
        }
    }
    if let Some(c) = also_from.iter().find(|c| free(c, &out)) {
        if (out.len() as f64) < limit {
            out.push(c.handle.clone());
        }
    }
    let slots: Vec<Vec<String>> = list(rule.map(|r| r.words.as_str()).unwrap_or(""), ",").iter().map(|e| list(e, "/")).collect();
    let mut filled: Vec<usize> = vec![];
    for item in accessories {
        if out.len() as f64 >= limit {
            break;
        }
        if !free(item, &out) || barred(never, product_title, &item.title) {
            continue;
        }
        let t = lower(&item.title);
        let Some(slot) = slots.iter().position(|words| has_any(&t, words)) else { continue };
        if filled.contains(&slot) {
            continue;
        }
        filled.push(slot);
        out.push(item.handle.clone());
    }
    out
}

/// What the Accessories block asks for (`AccessoriesQuery`, as its `resolveData` builds it).
pub struct Query {
    pub product_id: Uuid,
    pub handle: String,
    pub title: String,
    pub picks: Vec<String>,
    pub collection: String,
    pub rules: Vec<Rule>,
    pub never: String,
    pub limit: f64,
}

/// One variant of an accessory (`AddOnItem.variants`).
#[derive(Clone, Debug)]
pub struct AddOnVariant {
    pub id: String,
    pub title: String,
    pub price_paise: Option<i64>,
    pub mrp_paise: Option<i64>,
    pub purchasable: bool,
}

/// `AddOnItem`.
#[derive(Clone, Debug)]
pub struct AddOn {
    pub id: String,
    pub title: String,
    pub image: Option<PlainImage>,
    pub variants: Vec<AddOnVariant>,
}

/// `LOOK_AT`: how far into a collection the block looks for something that fits.
const LOOK_AT: i64 = 100;

fn candidates(cards: &[CardProduct]) -> Vec<Candidate> {
    cards.iter().map(|c| Candidate { handle: c.handle.clone(), title: c.title.clone(), in_stock: c.available > 0 }).collect()
}

/// `collectionCards(tx, handle, LOOK_AT)`: the collection's first products in its own order, as
/// cards; none for a collection that is not there. Err for the built-in `all` (the store's
/// newest, not ported) and an order this port does not know.
async fn collection_cards(tx: &Tx<'_>, handle: &str) -> Result<Result<Vec<CardProduct>, &'static str>, AnyErr> {
    collection_cards_up_to(tx, handle, LOOK_AT).await
}

/// `collectionCards(tx, handle, limit)`, as `collection_cards` reads it.
pub(super) async fn collection_cards_up_to(tx: &Tx<'_>, handle: &str, limit: i64) -> Result<Result<Vec<CardProduct>, &'static str>, AnyErr> {
    // `getCollectionByHandle`: the handle, its lower case, its slug; the earliest wins.
    let mut tries: Vec<String> = vec![];
    for t in [handle.to_string(), handle.to_lowercase(), own::slugify(handle)] {
        if !t.is_empty() && !tries.contains(&t) {
            tries.push(t);
        }
    }
    let rows = tx.query("select c.id, c.handle, c.sort_order from collection c where c.handle = any($1) and c.status = 'active' limit 10", &[&tries]).await?;
    let best = rows.iter().filter_map(|r| tries.iter().position(|t| *t == r.get::<_, String>(1)).map(|i| (i, r))).min_by_key(|(i, _)| *i).map(|(_, r)| r);
    let Some(found) = best else {
        return Ok(if handle == "all" { Err("blocks:KitAddOns:all") } else { Ok(vec![]) });
    };
    let id: Uuid = found.get(0);
    let Some(sort) = own::default_sort(&found.get::<_, String>(2)) else { return Ok(Err("blocks:KitAddOns:collection-sort")) };
    let id_s = id.to_string();
    let data = listing::browse_with(tx, Some(&id_s), &vec![], limit, None, Some((sort, 1))).await?;
    let handles: Vec<String> = data.products.iter().map(|p| p.handle.clone()).collect();
    Ok(Ok(card_data::load(tx, &handles, card_data::COLLECTION_PICTURES).await?))
}

/// `getProductByHandle` as the Accessories loader reads it, or None when the product is not
/// there. Each variant's `purchasable` is the product page's: sold here, priced, out, and in stock
/// or selling on pre-order (`purchasableFor` over the product's pre-order switch, its campaign from
/// `storefrontCampaigns` and the variant's override).
async fn add_on(tx: &Tx<'_>, handle: &str) -> Result<Result<Option<AddOn>, &'static str>, AnyErr> {
    let sql = format!(
        "select p.id, p.title, p.launch_at, p.preorder_enabled, p.preorder_campaign_id, {}, p.preorder_limit, p.preorder_own, p.preorder_button_label \
         from product p where p.handle = $1 and p.status = 'active'",
        sold_in_catalog("p.id")
    );
    let rows = tx.query(&sql, &[&handle]).await?;
    let Some(p) = rows.first() else { return Ok(Ok(None)) };
    let id: Uuid = p.get(0);
    let launch_at: Option<chrono::DateTime<chrono::Utc>> = p.get(2);
    let sold_here: bool = p.get(5);
    let own = card_data::Own { enabled: p.get(3), limit: p.get::<_, Option<i32>>(6).map(i64::from), keeps: p.get(7), button: p.get(8) };
    let campaign_id: Option<Uuid> = p.get(4);
    let campaigns = card_data::storefront_campaigns(tx, campaign_id.as_slice()).await?;
    let campaign = campaign_id.and_then(|c| campaigns.get(&c));
    let launched = launch_at.is_none_or(|t| chrono::Utc::now() >= t);
    let vs = tx
        .query(
            "select v.id, v.title, v.price_paise, v.mrp_paise, ss.on_hand, ss.reserved, v.track_inventory, v.preorder_override \
             from variant v \
             left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved from inventory_level where fulfils_online = true group by variant_id) ss \
               on ss.variant_id = v.id \
             where v.product_id = $1 and v.archived_at is null and v.hidden_on_store = false order by v.position asc",
            &[&id],
        )
        .await?;
    let mut variants = vec![];
    for r in &vs {
        let stock = card_data::Variant {
            id: r.get::<_, Uuid>(0).to_string(),
            price: r.get::<_, Option<i32>>(2).map(i64::from),
            mrp: r.get::<_, Option<i32>>(3).map(i64::from),
            on_hand: r.get::<_, Option<i32>>(4).map(i64::from),
            reserved: r.get::<_, Option<i32>>(5).map(i64::from),
            track: r.get(6),
            over: r.get(7),
        };
        variants.push(add_on_variant(&own, campaign, &stock, r.get(1), sold_here, launched));
    }
    let media = tx
        .query(
            "select m.url, m.alt, m.content_type, m.variants, m.width from product_media pm inner join media m on m.id = pm.media_id \
             where pm.product_id = $1 order by pm.position asc",
            &[&id],
        )
        .await?;
    let mut image = None;
    for r in &media {
        let content_type: Option<String> = r.get(2);
        if content_type.as_deref().is_some_and(|c| c.starts_with("video/")) {
            continue;
        }
        let variants: Option<Json> = r.get(3);
        let variants: Option<BTreeMap<String, ImageCopy>> = match variants {
            None | Some(Json::Null) => None,
            Some(v) => match serde_json::from_value(v) {
                Ok(m) => Some(m),
                Err(_) => return Ok(Err("blocks:KitAddOns:media")),
            },
        };
        image = Some(PlainImage { url: r.get(0), alt: r.get(1), content_type, variants, width: r.get::<_, Option<i32>>(4).map(i64::from), compact_url: None, thumbhash: None });
        break;
    }
    Ok(Ok(Some(AddOn { id: id.to_string(), title: p.get(1), image, variants })))
}

/// One accessory variant as the loader gives it: `purchasable` is
/// `soldHere && pricePaise != null && purchasableFor(p, v, launched, campaign)`.
pub(super) fn add_on_variant(own: &card_data::Own, campaign: Option<&card_data::Campaign>, v: &card_data::Variant, title: String, sold_here: bool, launched: bool) -> AddOnVariant {
    AddOnVariant {
        id: v.id.clone(),
        title,
        price_paise: v.price,
        mrp_paise: v.mrp,
        purchasable: sold_here && v.price.is_some() && card_data::purchasable(own, campaign, v, launched),
    }
}

/// `accessoriesFor`: the accessories to tick, best first, with their variants.
pub async fn accessories(tx: &Tx<'_>, q: &Query) -> Result<Result<Vec<AddOn>, &'static str>, AnyErr> {
    let own_collections: Vec<String> = tx
        .query(
            "select c.handle from collection_product cp inner join collection c on c.id = cp.collection_id where cp.product_id = $1 and c.status = 'active'",
            &[&q.product_id],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let rule = rule_for(&q.rules, &q.title, &own_collections);
    let picks = if q.picks.is_empty() { vec![] } else { card_data::load(tx, &q.picks, card_data::COLLECTION_PICTURES).await? };
    let also_from = match rule.filter(|r| !r.also_from.is_empty()) {
        Some(r) => match collection_cards(tx, &r.also_from).await? {
            Ok(c) => c,
            Err(why) => return Ok(Err(why)),
        },
        None => vec![],
    };
    let accessories = if rule.is_some() && !q.collection.is_empty() {
        match collection_cards(tx, &q.collection).await? {
            Ok(c) => c,
            Err(why) => return Ok(Err(why)),
        }
    } else {
        vec![]
    };
    let handles = pick(&q.handle, &q.title, rule, &candidates(&picks), &candidates(&also_from), &candidates(&accessories), &q.never, q.limit);
    let mut items = vec![];
    for h in &handles {
        match add_on(tx, h).await? {
            Err(why) => return Ok(Err(why)),
            Ok(Some(item)) if item.variants.iter().any(|v| v.purchasable) => items.push(item),
            Ok(_) => {}
        }
    }
    Ok(Ok(items))
}

/// `closestCards(productId, limit + 1)` then the grid's own cut: the related recommendations in
/// stock, as cards in that order, the product itself left out, at most `limit`.
pub async fn closest(tx: &Tx<'_>, product: Uuid, limit: i64, pictures: i64) -> Result<Vec<CardProduct>, AnyErr> {
    let found = crate::pages::data::related::related_products(tx, product, limit + 1, "related", None).await?;
    let handles: Vec<String> = found.iter().map(|p| p.handle.clone()).collect();
    if handles.is_empty() {
        return Ok(vec![]);
    }
    let cards = card_data::load(tx, &handles, pictures).await?;
    // `handles.flatMap((h) => cards.find((c) => c.handle === h) ?? [])`.
    let mut out: Vec<CardProduct> = handles.iter().filter_map(|h| cards.iter().find(|c| c.handle == *h).cloned()).collect();
    let own = product.to_string();
    out.retain(|c| c.id != own);
    out.truncate(limit.max(0) as usize);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(handle: &str, title: &str, in_stock: bool) -> Candidate {
        Candidate { handle: handle.into(), title: title.into(), in_stock }
    }

    fn waimers_rules() -> Vec<Rule> {
        let r = |collection: &str, has: &str, not: &str, also: &str, words: &str| Rule { collection: collection.into(), title_has: has.into(), title_not: not.into(), also_from: also.into(), words: words.into() };
        vec![
            r("mice", "x2 v3, x2h v3, xlite v4, x3 gaming, x2a v3", "crazylight, es ", "mousepads", "dongle/receiver, magic ice, supergrip, mousepad"),
            r("mice", "", "", "mousepads", "magic ice, silver fox, supergrip, mousepad"),
            r("glass-mousepads", "glass", "", "", "silver fox, dot skates, supergrip, sleeve"),
            r("mousepads", "", "", "", "magic ice, supergrip, sleeve"),
        ]
    }

    #[test]
    fn picks_the_first_fitting_rule() {
        let rules = waimers_rules();
        assert_eq!(rule_for(&rules, "Pulsar X2 V3 Mini", &["mice".into()]), Some(&rules[0]));
        // "es " sits in " pulsar x2 v3 es " (padded): the title words rule it out.
        assert_eq!(rule_for(&rules, "Pulsar X2 V3 ES", &["mice".into()]), Some(&rules[1]));
        assert_eq!(rule_for(&rules, "Superglide Glass", &["mousepads".into()]), Some(&rules[3]));
        assert_eq!(rule_for(&rules, "Superglide Glass", &["glass-mousepads".into()]), Some(&rules[2]));
        assert_eq!(rule_for(&rules, "Anything", &[]), None);
    }

    #[test]
    fn picks_like_typescript() {
        let rules = waimers_rules();
        let acc = vec![
            c("ice-1", "Magic Ice Skates", true),
            c("ice-2", "Magic Ice Skates v2", true),
            c("grip", "Supergrip tape", false),
            c("grip-2", "SuperGrip Tape", true),
            c("sleeve", "Wraith Sleeve", true),
            c("sleeve-2", "Pad sleeve", true),
        ];
        let got = pick("pad", "Pulsar ES2 pad", Some(&rules[3]), &[c("pick", "Pick", true), c("pad", "Self", true), c("out", "Out", false)], &[c("x", "X", false), c("y", "Y", true)], &acc, "4k dongle\nwraith sleeve | pulsar", 4.0);
        assert_eq!(got, vec!["pick", "y", "ice-1", "grip-2"]);
        let got = pick("pad", "Other pad", Some(&rules[3]), &[], &[], &acc, "4k dongle\nwraith sleeve | pulsar", 8.0);
        // The bar applies only to Pulsar products: the Wraith sleeve fills "sleeve" here.
        assert_eq!(got, vec!["ice-1", "grip-2", "sleeve"]);
        let got = pick("pad", "Pulsar pad", Some(&rules[3]), &[], &[], &acc, "4k dongle\nwraith sleeve | pulsar", 8.0);
        assert_eq!(got, vec!["ice-1", "grip-2", "sleeve-2"]);
        assert!(pick("pad", "Pad", None, &[], &[], &acc, "", 4.0).is_empty());
    }
}
