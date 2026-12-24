//! Pre-order rules a cart write reads: campaign terms (`campaignsByIds`, preorder/campaigns.ts),
//! `campaignApplies`, `resolvePreorderSettings` (only `enabled` and `limit`, all a cart write
//! needs), `lineAvailable` / `preorderCap` / `freeStock` (cart/cart-room.ts),
//! `preorderUnitPrice`, `campaignLineIsPreorder` and `mixedCartVerdict`.
use super::db::WTx;
use crate::AnyErr;
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

/// `PreorderCampaignTerms`, the fields cart writes read.
#[derive(Clone, Debug)]
pub struct Campaign {
    pub id: Uuid,
    pub name: String,
    pub status: String,
    pub limit: Option<i64>,
    pub discount_type: String,
    pub discount_value: Option<i64>,
    pub market_ids: Vec<Uuid>,
    pub location_ids: Vec<Uuid>,
    pub channels: Vec<String>,
    pub mixed_cart: String,
    pub sold_out_in_cart: String,
    /// `content.blockMessage`.
    pub block_message: Option<String>,
}

/// `campaignsByIds`: every campaign named (paused ones too; callers decide).
pub async fn campaigns_by_ids(tx: &WTx<'_>, ids: &[Option<Uuid>]) -> Result<HashMap<Uuid, Campaign>, AnyErr> {
    let mut wanted: Vec<Uuid> = ids.iter().flatten().copied().collect();
    wanted.sort();
    wanted.dedup();
    let mut out = HashMap::new();
    if wanted.is_empty() {
        return Ok(out);
    }
    for r in tx
        .query(
            "select id, name, status, \"limit\", discount_type, discount_value, market_ids, location_ids, \
               channels::text[], mixed_cart, sold_out_in_cart, content from preorder_campaign where id = any($1)",
            &[&wanted],
        )
        .await?
    {
        let content: Option<Value> = r.get(11);
        out.insert(
            r.get(0),
            Campaign {
                id: r.get(0),
                name: r.get(1),
                status: r.get(2),
                limit: r.get::<_, Option<i32>>(3).map(i64::from),
                discount_type: r.get(4),
                discount_value: r.get::<_, Option<i32>>(5).map(i64::from),
                market_ids: r.get(6),
                location_ids: r.get(7),
                channels: r.get(8),
                mixed_cart: r.get(9),
                sold_out_in_cart: r.get(10),
                block_message: content
                    .as_ref()
                    .and_then(|c| c.get("blockMessage"))
                    .and_then(Value::as_str)
                    .map(String::from),
            },
        );
    }
    Ok(out)
}

/// `activeOf`: an active campaign, else none.
pub fn active_of(campaigns: &HashMap<Uuid, Campaign>, id: Option<Uuid>) -> Option<Campaign> {
    id.and_then(|id| campaigns.get(&id)).filter(|c| c.status == "active").cloned()
}

/// `cartPrimaryMarketId`.
pub async fn primary_market(tx: &WTx<'_>) -> Result<Option<Uuid>, AnyErr> {
    Ok(tx.query("select id from market where is_primary = true", &[]).await?.first().map(|r| r.get(0)))
}

/// `campaignApplies` for the online store with a known market (`marketId` null = primary).
pub fn campaign_applies(c: &Campaign, market: Option<Uuid>, primary: Option<Uuid>) -> bool {
    if c.status != "active" || !c.channels.iter().any(|x| x == "online_store") {
        return false;
    }
    if c.market_ids.is_empty() {
        return true;
    }
    market.or(primary).is_some_and(|m| c.market_ids.contains(&m))
}

/// `applicableCampaign` (cart-room.ts).
pub async fn applicable_campaign(tx: &WTx<'_>, id: Option<Uuid>, market: Option<Uuid>) -> Result<Option<Campaign>, AnyErr> {
    let Some(id) = id else { return Ok(None) };
    let Some(c) = campaigns_by_ids(tx, &[Some(id)]).await?.remove(&id) else { return Ok(None) };
    let primary = if !c.market_ids.is_empty() && market.is_none() { primary_market(tx).await? } else { None };
    Ok(campaign_applies(&c, market, primary).then_some(c))
}

/// The product's pre-order columns `resolvePreorderSettings` reads for `enabled` and `limit`.
#[derive(Clone, Debug, Default)]
pub struct ProductPre {
    pub enabled: bool,
    pub limit: Option<i64>,
    pub own: Vec<String>,
}

/// `resolvePreorderSettings(...)` → (enabled, limit).
pub fn settings(p: &ProductPre, over: Option<&Value>, campaign: Option<&Campaign>) -> (bool, Option<i64>) {
    let (enabled, limit) = match campaign {
        // `campaignBase`: on, the campaign's limit unless the product keeps its own.
        Some(c) => (true, if p.own.iter().any(|f| f == "limit") { p.limit } else { c.limit }),
        None => (p.enabled, p.limit),
    };
    // A jsonb `null` override reads as none (Drizzle gives null).
    let Some(o) = over.filter(|o| !o.is_null()) else { return (enabled, limit) };
    let off = o.get("enabled") == Some(&Value::Bool(false));
    // `override.limit ?? base.limit`
    let own_limit = o.get("limit").and_then(Value::as_f64).map(|f| f as i64);
    (enabled && !off, own_limit.or(limit))
}

/// A variant's stock and pre-order columns, as `lineAvailable` reads them.
#[derive(Clone, Debug, Default)]
pub struct Availability {
    pub track: bool,
    pub gift_card: bool,
    pub on_hand: Option<i64>,
    pub reserved: Option<i64>,
    pub home_on_hand: Option<i64>,
    pub home_reserved: Option<i64>,
    pub over: Option<Value>,
    pub pre: ProductPre,
}

/// `lineAvailable`.
pub fn line_available(r: &Availability, campaign: Option<&Campaign>) -> i64 {
    if !r.track || r.gift_card {
        return 999;
    }
    let stock = (r.on_hand.unwrap_or(0) - r.reserved.unwrap_or(0)).max(0);
    let (enabled, limit) = settings(&r.pre, r.over.as_ref(), campaign);
    if !enabled {
        return stock;
    }
    let Some(limit) = limit else { return 999 };
    let home_free = (r.home_on_hand.unwrap_or(0) - r.home_reserved.unwrap_or(0)).max(0);
    let committed = (r.home_reserved.unwrap_or(0) - r.home_on_hand.unwrap_or(0)).max(0);
    stock.max(home_free + (limit - committed).max(0))
}

/// The stock columns of `sellableStock` + `homeSellingStock` for one variant.
const Q_AVAILABILITY: &str = "select v.track_inventory, p.is_gift_card, ss.on_hand, ss.reserved, hs.on_hand, hs.reserved, \
   v.preorder_override, p.preorder_enabled, p.preorder_limit, p.preorder_own \
 from variant v inner join product p on p.id = v.product_id \
 left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
            from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
 left join inventory_level hs on hs.variant_id = v.id and hs.id = ( \
    select il.id from inventory_level il join location l on l.id = il.location_id \
    where il.variant_id = v.id and il.fulfils_online order by l.is_default desc, l.priority, l.id limit 1) \
 where v.id = $1";

pub async fn availability(tx: &WTx<'_>, variant: Uuid) -> Result<Option<Availability>, AnyErr> {
    let rows = tx.query(Q_AVAILABILITY, &[&variant]).await?;
    Ok(rows.first().map(|r| Availability {
        track: r.get(0),
        gift_card: r.get(1),
        on_hand: r.get::<_, Option<i32>>(2).map(i64::from),
        reserved: r.get::<_, Option<i32>>(3).map(i64::from),
        home_on_hand: r.get::<_, Option<i32>>(4).map(i64::from),
        home_reserved: r.get::<_, Option<i32>>(5).map(i64::from),
        over: r.get(6),
        pre: ProductPre {
            enabled: r.get(7),
            limit: r.get::<_, Option<i32>>(8).map(i64::from),
            own: r.get::<_, Option<Vec<String>>>(9).unwrap_or_default(),
        },
    }))
}

/// `preorderCap`: None when nothing caps the line here.
pub async fn preorder_cap(tx: &WTx<'_>, variant: Uuid, campaign: Option<&Campaign>) -> Result<Option<i64>, AnyErr> {
    let Some(r) = availability(tx, variant).await? else { return Ok(None) };
    if !r.track || r.gift_card {
        return Ok(None);
    }
    let (enabled, limit) = settings(&r.pre, r.over.as_ref(), campaign);
    if !enabled || limit.is_none() {
        return Ok(None);
    }
    Ok(Some(line_available(&r, campaign)))
}

/// `freeStock`: at the campaign's locations when it names some.
pub async fn free_stock(tx: &WTx<'_>, variant: Uuid, campaign: Option<&Campaign>) -> Result<i64, AnyErr> {
    if let Some(c) = campaign.filter(|c| !c.location_ids.is_empty()) {
        return available_at(tx, variant, &c.location_ids).await;
    }
    let rows = tx
        .query(
            "select sum(on_hand)::int, sum(reserved)::int from inventory_level where variant_id = $1 and fulfils_online = true",
            &[&variant],
        )
        .await?;
    let (on, res) = rows
        .first()
        .map(|r| (r.get::<_, Option<i32>>(0).unwrap_or(0) as i64, r.get::<_, Option<i32>>(1).unwrap_or(0) as i64))
        .unwrap_or((0, 0));
    Ok((on - res).max(0))
}

/// `availableAtLocations` for one variant (0 when it has no row there).
pub async fn available_at(tx: &WTx<'_>, variant: Uuid, locations: &[Uuid]) -> Result<i64, AnyErr> {
    let v = vec![variant];
    let rows = tx
        .query(
            "select coalesce(sum(on_hand - reserved), 0)::int from inventory_level \
             where variant_id = any($1) and location_id = any($2) and fulfils_online = true group by variant_id",
            &[&v, &locations],
        )
        .await?;
    Ok(rows.first().map(|r| (r.get::<_, i32>(0) as i64).max(0)).unwrap_or(0))
}

/// `Math.round` in JS: halves go up.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `preorderUnitPrice`: percent (at most 90) or amount off, never below zero.
pub fn preorder_unit_price(price: i64, c: &Campaign) -> i64 {
    let v = match c.discount_value {
        Some(v) if v > 0 && c.discount_type != "none" => v,
        _ => return price,
    };
    if c.discount_type == "percentage" {
        let pct = v.min(90);
        return (price - js_round(price as f64 * pct as f64 / 100.0) as i64).max(0);
    }
    (price - v).max(0)
}

/// One line as `mixedCartVerdict` reads it.
#[derive(Clone, Debug)]
pub struct MixedLine {
    pub variant: Uuid,
    pub preorder: bool,
    pub gift_card: bool,
    pub mixed_cart: Option<String>,
    pub block_message: Option<String>,
    pub campaign_name: Option<String>,
}

fn strictness(rule: &str) -> i32 {
    match rule {
        "split" => 0,
        "together" => 1,
        "block" => 2,
        _ => -1,
    }
}

/// `mixedCartVerdict`: Some((message, campaign name)) when the cart is refused.
pub fn mixed_cart_blocked(lines: &[MixedLine]) -> Option<(Option<String>, Option<String>)> {
    let goods: Vec<&MixedLine> = lines.iter().filter(|l| !l.gift_card).collect();
    let preorders: Vec<&&MixedLine> = goods.iter().filter(|l| l.preorder).collect();
    let mixed = !preorders.is_empty() && goods.iter().any(|l| !l.preorder);
    if !mixed {
        return None;
    }
    let mut strictest: Option<&MixedLine> = None;
    for l in preorders {
        let Some(rule) = &l.mixed_cart else { continue };
        let beats = match strictest.and_then(|s| s.mixed_cart.as_deref()) {
            None => true,
            Some(s) => strictness(rule) > strictness(s),
        };
        if beats {
            strictest = Some(l);
        }
    }
    let s = strictest?;
    (s.mixed_cart.as_deref() == Some("block")).then(|| {
        let msg = s.block_message.as_deref().map(str::trim).filter(|m| !m.is_empty()).map(String::from);
        (msg, s.campaign_name.clone())
    })
}

/// `mixedCartLines`: the cart's lines as the rule reads them.
pub async fn mixed_cart_lines(tx: &WTx<'_>, cart: Uuid) -> Result<Vec<MixedLine>, AnyErr> {
    Ok(tx
        .query(
            "select l.variant_id, l.preorder, p.is_gift_card, c.status, c.mixed_cart, c.name, c.content \
             from cart_line l inner join variant v on v.id = l.variant_id inner join product p on p.id = v.product_id \
             left join preorder_campaign c on c.id = l.preorder_campaign_id where l.cart_id = $1",
            &[&cart],
        )
        .await?
        .iter()
        .map(|r| {
            let preorder: bool = r.get(1);
            let status: Option<String> = r.get(3);
            let content: Option<Value> = r.get(6);
            MixedLine {
                variant: r.get(0),
                preorder,
                gift_card: r.get(2),
                mixed_cart: if preorder && status.as_deref() == Some("active") { r.get(4) } else { None },
                block_message: content.as_ref().and_then(|c| c.get("blockMessage")).and_then(Value::as_str).map(String::from),
                campaign_name: r.get(5),
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(preorder: bool, rule: Option<&str>) -> MixedLine {
        MixedLine {
            variant: Uuid::nil(),
            preorder,
            gift_card: false,
            mixed_cart: rule.map(String::from),
            block_message: Some("  Keep apart ".into()),
            campaign_name: Some("Drop".into()),
        }
    }

    #[test]
    fn mixed_cart_rules() {
        assert_eq!(mixed_cart_blocked(&[line(true, Some("block"))]), None);
        assert_eq!(
            mixed_cart_blocked(&[line(true, Some("block")), line(false, None)]),
            Some((Some("Keep apart".into()), Some("Drop".into())))
        );
        assert_eq!(mixed_cart_blocked(&[line(true, Some("together")), line(false, None)]), None);
        assert_eq!(mixed_cart_blocked(&[line(true, None), line(false, None)]), None);
    }

    #[test]
    fn settings_merge() {
        let p = ProductPre { enabled: true, limit: Some(5), own: vec![] };
        assert_eq!(settings(&p, None, None), (true, Some(5)));
        assert_eq!(settings(&p, Some(&serde_json::json!({ "enabled": false })), None), (false, Some(5)));
        assert_eq!(settings(&p, Some(&serde_json::json!({ "limit": null })), None), (true, Some(5)));
        assert_eq!(settings(&p, Some(&serde_json::json!({ "limit": 2 })), None), (true, Some(2)));
    }
}
