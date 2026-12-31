//! The drawer's pure math: the rewards bar (`rewardProgress`, core cart-upsell/rewards.ts), the
//! "close the gap" order (`cartGap`, `gapPool`, `gapFirst`, upsell-gap.ts), the automatic picks'
//! discount on a card (`upsellOffPaise`, auto-upsell-offer.ts) and the automatic gift's plan
//! (`giftTierStates`, `planGiftSync`, auto-gift.ts).
use super::cards::Card;
use super::config::{Config, Reward, Rewards};
use crate::actions::discounts::{self, DCart, Rule};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug)]
pub struct TierProgress {
    pub id: String,
    pub label: String,
    pub reward: Reward,
    pub goal: f64,
    pub position: f64,
    pub reached: bool,
    pub remaining: f64,
    pub applied: bool,
    pub superseded: bool,
    pub gift_in_cart: bool,
    pub before_text: String,
    pub after_text: String,
}

#[derive(Clone, Debug)]
pub struct Progress {
    pub goal: String,
    pub fill: f64,
    pub tiers: Vec<TierProgress>,
    /// Index into `tiers` of the first not reached.
    pub next: Option<usize>,
    pub done: bool,
    pub done_text: String,
}

/// `rewardProgress`. `rules`: tier id → its stored discount; `applied`: the discount ids the
/// resolved cart discount used (None: reached counts as applied).
pub fn reward_progress(cart: &DCart, rewards: &Rewards, rules: &HashMap<String, Rule>, applied: Option<&HashSet<String>>) -> Progress {
    let mut sorted: Vec<_> = rewards.tiers.iter().collect();
    sorted.sort_by(|a, b| a.goal.partial_cmp(&b.goal).unwrap_or(std::cmp::Ordering::Equal));
    let top = sorted.last().map(|t| t.goal).unwrap_or(1.0);
    let ctx = discounts::Ctx::default();
    let mut tiers = vec![];
    for t in sorted {
        let Some(rule) = rules.get(&t.id) else { continue };
        let (amount, items) = discounts::goal_measure(cart, rule);
        let have = if rewards.goal == "amount" { amount } else { items };
        let reached = have >= t.goal && rule.status == "active";
        let gift_in_cart = match &t.reward {
            Reward::Gift { product_id, .. } => cart.lines.iter().any(|l| &l.product == product_id),
            _ => false,
        };
        let works = discounts::evaluate(cart, rule, &ctx).is_ok();
        tiers.push(TierProgress {
            id: t.id.clone(),
            label: t.label.clone(),
            reward: t.reward.clone(),
            goal: t.goal,
            position: (t.goal / top * 100.0).min(100.0),
            reached,
            remaining: (t.goal - have).max(0.0),
            applied: reached && works && applied.is_none_or(|a| a.contains(&rule.id)),
            superseded: reached && rule.goal_below.is_some_and(|b| have >= b),
            gift_in_cart,
            before_text: t.before_text.clone(),
            after_text: t.after_text.clone(),
        });
    }
    let next = tiers.iter().position(|t| !t.reached);
    let last = tiers.iter().rev().find(|t| t.reached);
    let from_pos = last.map(|t| t.position).unwrap_or(0.0);
    let from_goal = last.map(|t| t.goal).unwrap_or(0.0);
    let fill = match next {
        None => {
            if tiers.is_empty() {
                0.0
            } else {
                100.0
            }
        }
        Some(i) => {
            let n = &tiers[i];
            let span = n.goal - from_goal;
            let span = if span == 0.0 { 1.0 } else { span };
            from_pos + (n.position - from_pos) * ((n.goal - n.remaining - from_goal) / span).clamp(0.0, 1.0).max(0.0)
        }
    };
    Progress { goal: rewards.goal.clone(), fill, done: !tiers.is_empty() && next.is_none(), tiers, next, done_text: rewards.done_text.clone() }
}

/// `UpsellGap`: paise still to add and the tier's label.
#[derive(Clone, Debug, PartialEq)]
pub struct Gap {
    pub remaining: f64,
    pub reward: String,
}

/// `gapPool`.
pub fn gap_pool(limit: usize) -> usize {
    12usize.min(limit.max(limit * 3))
}

/// `cartGap`.
pub fn cart_gap(config: &Config, cart: &DCart, rules: &HashMap<String, Rule>) -> Option<Gap> {
    if !config.upsells.close_gap || cart.lines.is_empty() {
        return None;
    }
    if !config.on("rewards") || config.rewards.tiers.is_empty() {
        return None;
    }
    let p = reward_progress(cart, &config.rewards, rules, None);
    if p.goal != "amount" {
        return None;
    }
    let n = &p.tiers[p.next?];
    (n.remaining > 0.0).then(|| Gap { remaining: n.remaining, reward: n.label.clone() })
}

/// `gapFirst`: in-stock cards whose shown price closes the gap first, nearest above it first.
pub fn gap_first(upsells: Vec<Card>, gap: f64) -> Vec<Card> {
    let mut closers: Vec<(Card, i64, usize)> = vec![];
    let mut rest = vec![];
    for (i, u) in upsells.into_iter().enumerate() {
        let shown = u.variants.iter().find(|v| v.available && v.preorder.is_none()).or_else(|| u.variants.iter().find(|v| v.available));
        match shown {
            Some(v) if v.preorder.is_none() && v.price as f64 >= gap => {
                let over = v.price - gap as i64;
                closers.push((u, over, i));
            }
            _ => rest.push(u),
        }
    }
    closers.sort_by(|a, b| a.1.cmp(&b.1).then(a.2.cmp(&b.2)));
    closers.into_iter().map(|c| c.0).chain(rest).collect()
}

/// `upsellOffPaise`: a percent in basis points rounded as checkout rounds, never above the price.
pub fn upsell_off(method: &str, value: f64, price: i64) -> i64 {
    let raw = if method == "percent" { discounts::round_whole(price as f64 * value / 10_000.0) } else { value };
    (raw.min(price as f64).max(0.0)) as i64
}

/// `GiftMemory`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Memory {
    pub added: Vec<String>,
    pub declined: Vec<String>,
}

/// `GiftTierState`.
#[derive(Clone, Debug)]
pub struct GiftTier {
    pub product_id: String,
    pub earned: bool,
}

/// `giftTierStates` from the bar.
pub fn gift_tiers(config: &Config, progress: Option<&Progress>) -> Vec<GiftTier> {
    let Some(p) = progress.filter(|_| config.rewards.auto_gift) else { return vec![] };
    config
        .rewards
        .tiers
        .iter()
        .filter_map(|t| {
            let Reward::Gift { product_id, variant_id } = &t.reward else { return None };
            if product_id.is_empty() || variant_id.is_empty() {
                return None;
            }
            let bar = p.tiers.iter().find(|b| b.id == t.id)?;
            Some(GiftTier { product_id: product_id.clone(), earned: bar.reached && !bar.superseded })
        })
        .collect()
}

/// Whether `planGiftSync` would change anything (an add, a quantity, or the memory cookie).
pub fn gift_sync_needed(tiers: &[GiftTier], lines: &[(String, i64)], memory: &Memory) -> bool {
    let mut added: Vec<String> = memory.added.clone();
    let mut declined: Vec<String> = memory.declined.clone();
    let mut seen = HashSet::new();
    let mut act = false;
    for t in tiers {
        if !seen.insert(t.product_id.clone()) {
            continue;
        }
        let line = lines.iter().any(|l| l.0 == t.product_id);
        let was_added = added.contains(&t.product_id);
        if t.earned && !line {
            if was_added {
                added.retain(|x| x != &t.product_id);
                if !declined.contains(&t.product_id) {
                    declined.push(t.product_id.clone());
                }
            } else if !declined.contains(&t.product_id) {
                act = true;
            }
        } else if !t.earned && line && was_added {
            act = true;
        } else if !t.earned && !line {
            added.retain(|x| x != &t.product_id);
        }
    }
    let cut = |v: Vec<String>| v[v.len().saturating_sub(8)..].to_vec();
    act || cut(added) != memory.added || cut(declined) != memory.declined
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::actions::discounts::Line;

    fn cart(paise: f64) -> DCart {
        DCart { lines: vec![Line { product: "p".into(), variant: None, collections: vec![], quantity: 1.0, unit: paise }], shipping: 0.0 }
    }

    #[test]
    fn gap_pool_and_off() {
        assert_eq!((gap_pool(1), gap_pool(3), gap_pool(6)), (3, 9, 12));
        assert_eq!(upsell_off("percent", 1000.0, 99_900), 10_000); // 9,990 paise to a whole rupee
        assert_eq!(upsell_off("fixed", 50_000.0, 20_000), 20_000);
    }

    #[test]
    fn gift_memory_plan() {
        let t = vec![GiftTier { product_id: "g".into(), earned: true }];
        // Earned, not in the cart, never added: add it.
        assert!(gift_sync_needed(&t, &[], &Memory::default()));
        // Earned and in the cart: nothing to do.
        assert!(!gift_sync_needed(&t, &[("g".into(), 1)], &Memory::default()));
        // Declined before: nothing.
        assert!(!gift_sync_needed(&t, &[], &Memory { added: vec![], declined: vec!["g".into()] }));
        // Added by the drawer, then taken out by the shopper: the memory changes.
        assert!(gift_sync_needed(&t, &[], &Memory { added: vec!["g".into()], declined: vec![] }));
        let lost = vec![GiftTier { product_id: "g".into(), earned: false }];
        assert!(gift_sync_needed(&lost, &[("g".into(), 1)], &Memory { added: vec!["g".into()], declined: vec![] }));
        assert!(!gift_sync_needed(&lost, &[("g".into(), 1)], &Memory::default()));
    }

    #[test]
    fn empty_bar() {
        let r = Rewards { goal: "amount".into(), auto_gift: false, done_text: "x".into(), tiers: vec![] };
        let p = reward_progress(&cart(100.0), &r, &HashMap::new(), None);
        assert_eq!((p.fill, p.done, p.next), (0.0, false, None));
    }
}
