//! The cart's pre-order and buy rules, copied from packages/core/src: campaign terms
//! (`campaignsByIds`, preorder/campaigns-service.ts), `campaignApplies`, `resolvePreorderSettings`
//! (only `enabled` and `limit`, all the cart needs), `lineAvailable` (cart/cart-room.ts),
//! `preorderUnitPrice`, `campaignLineIsPreorder`, `mixedCartVerdict` and `buyState`
//! (cart/buyable.ts). Moved here from storefront-rs (actions/preorder.rs) on 25 Dec 2026 so
//! worker-rs reads the same rule; behaviour unchanged.
use chrono::{DateTime, Utc};
use serde_json::Value;
use std::collections::HashMap;
use tokio_postgres::Row;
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

/// `campaignsByIds`: every campaign named (paused ones too; callers decide). `$1` is a uuid[];
/// read each row with [`Campaign::from_row`].
pub const CAMPAIGNS_BY_IDS: &str = "select id, name, status, \"limit\", discount_type, discount_value, market_ids, location_ids, \
   channels::text[], mixed_cart, sold_out_in_cart, content from preorder_campaign where id = any($1)";

impl Campaign {
    /// One row of [`CAMPAIGNS_BY_IDS`].
    pub fn from_row(r: &Row) -> Campaign {
        let content: Option<Value> = r.get(11);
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
            block_message: content.as_ref().and_then(|c| c.get("blockMessage")).and_then(Value::as_str).map(String::from),
        }
    }
}

/// The distinct ids named, sorted: the `$1` of [`CAMPAIGNS_BY_IDS`] (empty: skip the query).
pub fn wanted_ids(ids: &[Option<Uuid>]) -> Vec<Uuid> {
    let mut wanted: Vec<Uuid> = ids.iter().flatten().copied().collect();
    wanted.sort();
    wanted.dedup();
    wanted
}

/// `activeOf`: an active campaign, else none.
pub fn active_of(campaigns: &HashMap<Uuid, Campaign>, id: Option<Uuid>) -> Option<Campaign> {
    id.and_then(|id| campaigns.get(&id)).filter(|c| c.status == "active").cloned()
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

/// `campaignLineIsPreorder`.
pub fn line_is_preorder(tracked: bool, available: i64, quantity: i64) -> bool {
    tracked && available < quantity
}

/// How one unit sells now (`BuyState.kind`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BuyKind {
    Stock,
    Preorder,
}

/// `buyState(row, campaign, campaignFree)` reduced to what callers read: None when Add to cart
/// would refuse one unit, else how it sells and the line's unit price. `r.home_*` must hold the
/// home selling stock for a variant with a pre-order limit (as `buyStates` reads it); `campaign`
/// is the one that applies here; `campaign_free` its own locations' free stock when it names some.
pub fn buy_state(
    r: &Availability,
    price: Option<i64>,
    launch_at: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
    campaign: Option<&Campaign>,
    campaign_free: Option<i64>,
) -> Option<(BuyKind, i64)> {
    let price = price?;
    // `isLaunched`: no date, or now at/after it.
    if launch_at.is_some_and(|l| now < l) {
        return None;
    }
    let (enabled, _) = settings(&r.pre, r.over.as_ref(), campaign);
    let free = (r.on_hand.unwrap_or(0) - r.reserved.unwrap_or(0)).max(0);
    let available = if enabled { campaign_free.unwrap_or(free) } else { free };
    if !line_is_preorder(r.track && !r.gift_card, available, 1) {
        return Some((BuyKind::Stock, price));
    }
    if !enabled || line_available(r, campaign) < 1 {
        return None;
    }
    Some((BuyKind::Preorder, campaign.map(|c| preorder_unit_price(price, c)).unwrap_or(price)))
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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

    fn campaign(limit: Option<i64>) -> Campaign {
        Campaign {
            id: Uuid::nil(),
            name: "Drop".into(),
            status: "active".into(),
            limit,
            discount_type: "percentage".into(),
            discount_value: Some(10),
            market_ids: vec![],
            location_ids: vec![],
            channels: vec!["online_store".into()],
            mixed_cart: "split".into(),
            sold_out_in_cart: "block".into(),
            block_message: None,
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
        assert_eq!(settings(&p, Some(&json!({ "enabled": false })), None), (false, Some(5)));
        assert_eq!(settings(&p, Some(&json!({ "limit": null })), None), (true, Some(5)));
        assert_eq!(settings(&p, Some(&json!({ "limit": 2 })), None), (true, Some(2)));
    }

    #[test]
    fn buy_states() {
        let now = Utc::now();
        let tracked = |on: i64, pre: bool| Availability {
            track: true,
            on_hand: Some(on),
            reserved: Some(0),
            pre: ProductPre { enabled: pre, ..Default::default() },
            ..Default::default()
        };
        assert_eq!(buy_state(&tracked(2, false), Some(100), None, now, None, None), Some((BuyKind::Stock, 100)));
        assert_eq!(buy_state(&tracked(0, false), Some(100), None, now, None, None), None);
        assert_eq!(buy_state(&tracked(0, true), Some(100), None, now, None, None), Some((BuyKind::Preorder, 100)));
        assert_eq!(buy_state(&tracked(2, false), None, None, now, None, None), None);
        assert_eq!(buy_state(&tracked(2, false), Some(100), Some(now + chrono::Duration::days(1)), now, None, None), None);
        // A campaign turns it on, takes 10% off, and its sold-out stock is its own locations'.
        let c = campaign(None);
        assert_eq!(buy_state(&tracked(2, false), Some(100), None, now, Some(&c), Some(0)), Some((BuyKind::Preorder, 90)));
        // A limit used up (home stock 0, 3 reserved past it, limit 3) refuses.
        let mut full = tracked(0, false);
        full.reserved = Some(3);
        full.home_reserved = Some(3);
        full.home_on_hand = Some(0);
        assert_eq!(buy_state(&full, Some(100), None, now, Some(&campaign(Some(3))), None), None);
        assert_eq!(buy_state(&full, Some(100), None, now, Some(&campaign(Some(4))), None), Some((BuyKind::Preorder, 90)));
        // Untracked and gift cards always sell from stock.
        let mut gift = tracked(0, false);
        gift.gift_card = true;
        assert_eq!(buy_state(&gift, Some(100), None, now, None, None), Some((BuyKind::Stock, 100)));
    }
}
