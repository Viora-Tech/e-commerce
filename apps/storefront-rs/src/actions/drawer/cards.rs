//! The Cart drawer's product cards (`productCards`, core cart-upsell/product-cards.ts) with each
//! variant's buy state (`buyStates`, core cart/buyable.ts, on the shared rule in
//! `commerce_rules::preorder::buy_state`) and, for pre-orders offered as suggestions, their terms
//! (`resolveShipDate` + `preorderNoteText(campaignNoteSource(..., 'cart'))`).
use crate::actions::db::WTx;
use crate::actions::preorder::{self, Campaign, ProductPre};
use commerce_rules::preorder::BuyKind;
use crate::pages::render::main_product::html::js_trim;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use commerce_rules::preorder::Availability;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// The market `campaignApplies` is told: `Unknown` leaves the market out (cards for the cart's own
/// lines and the add-ons), `Known(None)` is the primary market.
#[derive(Clone, Copy, Debug)]
pub enum Market {
    Unknown,
    Known(Option<Uuid>),
}

/// A pre-order variant's terms on a suggested card.
#[derive(Clone, Debug, PartialEq)]
pub struct Terms {
    pub ship_date: Option<String>,
    pub note: Option<String>,
}

#[derive(Clone, Debug)]
pub struct CardVariant {
    pub id: Uuid,
    pub title: String,
    pub price: i64,
    pub available: bool,
    pub preorder: Option<Terms>,
    /// `lessPaise` (the automatic picks' discount).
    pub less: Option<i64>,
}

impl CardVariant {
    pub fn json(&self) -> Value {
        let mut v = json!({ "id": self.id.to_string(), "title": self.title, "pricePaise": self.price, "available": self.available });
        if let Some(t) = &self.preorder {
            v["preorder"] = json!({ "shipDate": t.ship_date, "note": t.note });
        }
        if let Some(l) = self.less {
            v["lessPaise"] = json!(l);
        }
        v
    }
}

/// `BuyState`, the parts the drawer reads after the card is made.
#[derive(Clone, Debug)]
pub struct Buy {
    pub line_preorder: bool,
    pub gift_card: bool,
    pub campaign: Option<Campaign>,
}

#[derive(Clone, Debug)]
pub struct Card {
    pub product_id: Uuid,
    pub handle: String,
    pub title: String,
    pub image_url: Option<String>,
    pub compare_at: Option<i64>,
    pub variants: Vec<CardVariant>,
    pub mrp: HashMap<Uuid, Option<i64>>,
    pub buy: HashMap<Uuid, Buy>,
}

impl Card {
    /// `drawerUpsell`: the card as the browser gets it.
    pub fn json(&self) -> Value {
        json!({
            "productId": self.product_id.to_string(),
            "handle": self.handle,
            "title": self.title,
            "imageUrl": self.image_url,
            "compareAtPaise": self.compare_at,
            "variants": self.variants.iter().map(CardVariant::json).collect::<Vec<_>>(),
        })
    }
}

/// A campaign's own ship date, days and words (the parts `Campaign` leaves out).
struct CampaignExtra {
    ship_date: Option<DateTime<Utc>>,
    ships_in_days: Option<i64>,
    content: Value,
}

/// `parseDate` of an override's `shipDate`: `Err` for a string Rust might read differently from
/// JavaScript's `new Date` (only ISO times and plain dates are read).
fn override_date(v: &Value) -> Result<Option<DateTime<Utc>>, ()> {
    match v {
        Value::Null => Ok(None),
        Value::String(t) if t.is_empty() => Ok(None),
        Value::String(_) => crate::pages::render::main_product::load::parse_date(v).map(Some).ok_or(()),
        _ => Err(()),
    }
}

/// `toISOString`.
pub fn iso(d: DateTime<Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

struct Row {
    variant: Uuid,
    price: Option<i64>,
    avail: Availability,
    launch: Option<DateTime<Utc>>,
    campaign_id: Option<Uuid>,
    ship_date: Option<DateTime<Utc>>,
    ships_in_days: Option<i64>,
    product: Uuid,
    handle: String,
    title: String,
    variant_title: String,
    mrp: Option<i64>,
    note: Option<String>,
}

/// `productFirstImages`.
pub async fn first_images(tx: &WTx<'_>, ids: &[Uuid]) -> Result<HashMap<Uuid, String>, AnyErr> {
    let mut out = HashMap::new();
    if ids.is_empty() {
        return Ok(out);
    }
    let ids = ids.to_vec();
    for r in tx
        .query(
            "select pm.product_id, m.url from product_media pm inner join media m on m.id = pm.media_id \
             where pm.product_id = any($1) order by pm.position asc",
            &[&ids],
        )
        .await?
    {
        out.entry(r.get(0)).or_insert(r.get(1));
    }
    Ok(out)
}

/// `productCards(ctx, ids, { preorder, marketId })`: products on sale with their variants, in the
/// ids' order. `Ok(Err(why))`: a value Rust is unsure it reads as Next does.
pub async fn product_cards(tx: &WTx<'_>, ids: &[Uuid], preorder_on: bool, market: Market) -> Result<Result<Vec<Card>, &'static str>, AnyErr> {
    let mut seen = HashSet::new();
    let unique: Vec<Uuid> = ids.iter().copied().filter(|i| seen.insert(*i)).collect();
    if unique.is_empty() {
        return Ok(Ok(vec![]));
    }
    let rows = tx
        .query(
            "select v.id, v.price_paise, v.track_inventory, v.preorder_override, p.is_gift_card, p.launch_at, \
               p.preorder_campaign_id, p.preorder_enabled, p.preorder_ship_date, p.preorder_ships_in_days, \
               p.preorder_limit, p.preorder_own, p.id, p.handle, p.title, v.title, v.mrp_paise, p.preorder_note, \
               ss.on_hand, ss.reserved \
             from product p inner join variant v on v.product_id = p.id \
             left join (select il.variant_id, sum(il.on_hand)::int as on_hand, sum(il.reserved)::int as reserved \
                        from inventory_level il inner join variant sv on sv.id = il.variant_id \
                        where il.fulfils_online = true and sv.product_id = any($1) group by il.variant_id) ss on ss.variant_id = v.id \
             where p.id = any($1) and p.status = 'active' and v.hidden_on_store = false and v.archived_at is null \
             order by v.position asc",
            &[&unique],
        )
        .await?;
    let mut list: Vec<Row> = rows
        .iter()
        .map(|r| Row {
            variant: r.get(0),
            price: r.get::<_, Option<i32>>(1).map(i64::from),
            avail: Availability {
                track: r.get(2),
                gift_card: r.get(4),
                on_hand: r.get::<_, Option<i32>>(18).map(i64::from),
                reserved: r.get::<_, Option<i32>>(19).map(i64::from),
                home_on_hand: None,
                home_reserved: None,
                over: r.get::<_, Option<Value>>(3).filter(|o| !o.is_null()),
                pre: ProductPre {
                    enabled: r.get(7),
                    limit: r.get::<_, Option<i32>>(10).map(i64::from),
                    own: r.get::<_, Option<Vec<String>>>(11).unwrap_or_default(),
                },
            },
            launch: r.get(5),
            campaign_id: r.get(6),
            ship_date: r.get(8),
            ships_in_days: r.get::<_, Option<i32>>(9).map(i64::from),
            product: r.get(12),
            handle: r.get(13),
            title: r.get(14),
            variant_title: r.get(15),
            mrp: r.get::<_, Option<i32>>(16).map(i64::from),
            note: r.get(17),
        })
        .collect();
    let images = first_images(tx, &unique).await?;

    // `buyStates`: the campaigns that apply here.
    let all = preorder::campaigns_by_ids(tx, &list.iter().map(|r| r.campaign_id).collect::<Vec<_>>()).await?;
    let primary = match market {
        Market::Known(None) if all.values().any(|c| !c.market_ids.is_empty()) => preorder::primary_market(tx).await?,
        _ => None,
    };
    let campaigns: HashMap<Uuid, Campaign> = all
        .into_iter()
        .filter(|(_, c)| match market {
            Market::Unknown => c.status == "active" && c.channels.iter().any(|x| x == "online_store"),
            Market::Known(m) => preorder::campaign_applies(c, m, primary),
        })
        .collect();
    let campaign_of = |r: &Row| r.campaign_id.and_then(|id| campaigns.get(&id));
    // A limit counts the units sold past stock at the home selling row.
    let limited: Vec<Uuid> = list
        .iter()
        .filter(|r| {
            let (enabled, limit) = preorder::settings(&r.avail.pre, r.avail.over.as_ref(), campaign_of(r));
            r.avail.track && enabled && limit.is_some()
        })
        .map(|r| r.variant)
        .collect();
    if !limited.is_empty() {
        let mut home: HashMap<Uuid, (Option<i64>, Option<i64>)> = HashMap::new();
        for h in tx
            .query(
                "select v.id, hs.on_hand, hs.reserved from variant v \
                 left join inventory_level hs on hs.variant_id = v.id and hs.id = ( \
                   select il.id from inventory_level il join location lo on lo.id = il.location_id \
                   where il.variant_id = v.id and il.fulfils_online order by lo.is_default desc, lo.priority, lo.id limit 1) \
                 where v.id = any($1)",
                &[&limited],
            )
            .await?
        {
            home.insert(h.get(0), (h.get::<_, Option<i32>>(1).map(i64::from), h.get::<_, Option<i32>>(2).map(i64::from)));
        }
        for r in list.iter_mut().filter(|r| limited.contains(&r.variant)) {
            let (on, res) = home.get(&r.variant).copied().unwrap_or((None, None));
            r.avail.home_on_hand = on;
            r.avail.home_reserved = res;
        }
    }
    // `availableAtLocations` for campaigns that name their locations (0 without a row there).
    let mut located: HashMap<Uuid, i64> = HashMap::new();
    for c in campaigns.values().filter(|c| !c.location_ids.is_empty()) {
        let vids: Vec<Uuid> = list.iter().filter(|r| r.campaign_id == Some(c.id)).map(|r| r.variant).collect();
        if vids.is_empty() {
            continue;
        }
        let mut at: HashMap<Uuid, i64> = HashMap::new();
        for r in tx
            .query(
                "select variant_id, coalesce(sum(on_hand - reserved), 0)::int from inventory_level \
                 where variant_id = any($1) and location_id = any($2) and fulfils_online = true group by variant_id",
                &[&vids, &c.location_ids],
            )
            .await?
        {
            at.insert(r.get(0), (r.get::<_, i32>(1) as i64).max(0));
        }
        for v in vids {
            located.insert(v, at.get(&v).copied().unwrap_or(0));
        }
    }
    let now = Utc::now();
    let mut states: HashMap<Uuid, (BuyKind, i64, Buy)> = HashMap::new();
    for r in &list {
        let c = campaign_of(r);
        if let Some((kind, price)) = commerce_rules::preorder::buy_state(&r.avail, r.price, r.launch, now, c, located.get(&r.variant).copied()) {
            let (enabled, _) = preorder::settings(&r.avail.pre, r.avail.over.as_ref(), c);
            let line_preorder = kind == BuyKind::Preorder || (enabled && c.is_none());
            states.insert(r.variant, (kind, price, Buy { line_preorder, gift_card: r.avail.gift_card, campaign: c.cloned() }));
        }
    }

    // Terms for the pre-orders offered: the campaign's ship date and words, and the store's note.
    let offers_preorder = preorder_on && states.values().any(|s| s.0 == BuyKind::Preorder);
    let mut extras: HashMap<Uuid, CampaignExtra> = HashMap::new();
    let mut store_note: Option<String> = None;
    if offers_preorder {
        let ids: Vec<Uuid> = campaigns.keys().copied().collect();
        if !ids.is_empty() {
            for r in tx.query("select id, ship_date, ships_in_days, content from preorder_campaign where id = any($1)", &[&ids]).await? {
                extras.insert(
                    r.get(0),
                    CampaignExtra { ship_date: r.get(1), ships_in_days: r.get::<_, Option<i32>>(2).map(i64::from), content: r.get::<_, Option<Value>>(3).unwrap_or(Value::Null) },
                );
            }
        }
        let s: Option<Value> = tx.query("select preorder from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
        store_note = crate::pages::render::main_product::load::store_preorder(s.as_ref()).0;
    }
    let terms_of = |r: &Row, c: Option<&Campaign>| -> Result<Terms, ()> {
        let keeps = |f: &str| r.avail.pre.own.iter().any(|o| o == f);
        let extra = c.and_then(|c| extras.get(&c.id));
        let (mut ship, mut days) = match extra {
            Some(e) if !keeps("shipping") => (e.ship_date, e.ships_in_days),
            _ => (r.ship_date, r.ships_in_days),
        };
        if let Some(o) = r.avail.over.as_ref() {
            let o = o.as_object().ok_or(())?;
            if let Some(v) = o.get("shipDate") {
                ship = override_date(v)?;
            }
            if let Some(v) = o.get("shipsInDays") {
                days = match v {
                    Value::Null => None,
                    Value::Number(n) => Some(n.as_i64().ok_or(())?),
                    _ => return Err(()),
                };
            }
        }
        let ship = ship.or_else(|| days.filter(|d| *d >= 0).map(|d| now + chrono::Duration::milliseconds(d * 86_400_000)));
        let product_note = r.note.as_deref().map(js_trim).filter(|n| !n.is_empty()).map(String::from);
        let source = match extra {
            Some(e) if !keeps("note") => {
                e.content.get("cartLineText").and_then(Value::as_str).map(js_trim).filter(|t| !t.is_empty()).map(String::from).or(product_note)
            }
            _ => product_note,
        };
        Ok(Terms {
            ship_date: ship.map(iso),
            note: crate::pages::render::main_product::preorder_note_text(source.as_deref(), store_note.as_deref(), ship),
        })
    };

    let mut by_id: HashMap<Uuid, Card> = HashMap::new();
    for r in &list {
        let Some(price) = r.price else { continue };
        let card = by_id.entry(r.product).or_insert_with(|| Card {
            product_id: r.product,
            handle: r.handle.clone(),
            title: r.title.clone(),
            image_url: images.get(&r.product).cloned(),
            compare_at: None,
            variants: vec![],
            mrp: HashMap::new(),
            buy: HashMap::new(),
        });
        let state = states.get(&r.variant);
        let as_pre = state.filter(|s| s.0 == BuyKind::Preorder && preorder_on);
        let terms = match as_pre {
            Some(s) => match terms_of(r, s.2.campaign.as_ref()) {
                Ok(t) => Some(t),
                Err(()) => return Ok(Err("drawer:preorder-date")),
            },
            None => None,
        };
        card.variants.push(CardVariant {
            id: r.variant,
            title: r.variant_title.clone(),
            price: as_pre.map(|s| s.1).unwrap_or(price),
            available: state.is_some_and(|s| s.0 == BuyKind::Stock) || as_pre.is_some(),
            preorder: terms,
            less: None,
        });
        if let Some(s) = state {
            card.buy.insert(r.variant, s.2.clone());
        }
        card.mrp.insert(r.variant, r.mrp);
        if card.compare_at.is_none() && r.mrp.is_some_and(|m| m > price) {
            card.compare_at = r.mrp;
        }
    }
    Ok(Ok(unique.iter().filter_map(|id| by_id.remove(id)).collect()))
}
