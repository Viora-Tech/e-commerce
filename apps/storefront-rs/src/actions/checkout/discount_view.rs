//! The discount line of the checkout summary: `cartDiscountView` (apps/storefront/src/lib/
//! discount-view.ts) on the checkout's cart. The signed-in shopper (`currentCustomer`) and, once
//! typed, checkout's contact decide offers limited to customers, segments or a first order: a
//! code refused only for this contact stays (Pay names it), otherwise it is resolved again for
//! the signed-in shopper alone. A code that stopped working comes back as `codeRejected`.
//!
//! The Quantity breaks parts (29 Dec): `cartGiftNeeds` ("Add N more to get your free gift",
//! deals.rs), `tierNudges` (discounts.rs), the app's two switches (`breaksSettings`: `cartChip`,
//! `cartNudge`), `cartNudge` and `cartLineBreaks` (storefront `lib/cart-breaks.ts`) on the
//! cart's lines as `getCart` shows them (`tier::cart_lines_view`, read as they stand: the page
//! read, and re-priced, the cart before asking).
//!
//! Hands back only where the discount engine does (a rule limited to customer segments).
use crate::actions::db::WTx;
use crate::actions::discounts::{self, Applied, Shopper, Tier, TierNudge};
use crate::actions::tier::{self, LineView};
use crate::actions::zodish::J;
use crate::AnyErr;
use serde_json::Value;
use std::collections::HashSet;
use uuid::Uuid;

use super::gst::allocate_paise;

pub enum View {
    Answer(J),
    Fallback(&'static str),
}

/// Checkout's contact (`{ email, phone }`, either may be null).
#[derive(Clone, Debug, Default)]
pub struct Contact {
    pub email: Option<String>,
    pub phone: Option<String>,
}

/// The Quantity breaks app's switches (`QuantityBreaksSettings`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BreaksSettings {
    pub cart_chip: bool,
    pub cart_nudge: bool,
}

/// `parseQuantityBreaksSettings(appSettingsOf(parseAppsSettings(store.apps), 'quantity-breaks'))`:
/// defaults (both on) for anything the schemas refuse.
pub fn breaks_settings(apps: Option<&Value>) -> BreaksSettings {
    const DEFAULTS: BreaksSettings = BreaksSettings { cart_chip: true, cart_nudge: true };
    // `AppsSettingsSchema`: { installed: string(min 1)[] = [], settings?: record }.
    let Some(Value::Object(a)) = apps else { return DEFAULTS };
    match a.get("installed") {
        None => {}
        Some(Value::Array(list)) if list.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty())) => {}
        Some(_) => return DEFAULTS,
    }
    let raw = match a.get("settings") {
        None => None,
        Some(Value::Object(m)) => m.get("quantity-breaks"),
        Some(_) => return DEFAULTS,
    };
    // `safeParse(raw ?? {})`: an object whose two keys are booleans when present.
    let m = match raw {
        None | Some(Value::Null) => return DEFAULTS,
        Some(Value::Object(m)) => m,
        Some(_) => return DEFAULTS,
    };
    let flag = |k: &str| -> Option<bool> {
        match m.get(k) {
            None => Some(true),
            Some(Value::Bool(b)) => Some(*b),
            Some(_) => None,
        }
    };
    match (flag("cartChip"), flag("cartNudge")) {
        (Some(cart_chip), Some(cart_nudge)) => BreaksSettings { cart_chip, cart_nudge },
        _ => DEFAULTS,
    }
}

/// `percentOf`: a percent tier's value in percent (basis points / 100), else null.
fn percent_of(t: &Tier) -> J {
    if t.method == "percent" {
        J::Num(t.value / 100.0)
    } else {
        J::Null
    }
}

/// `cartLineBreaks`: each deal line's part of the saving, by line id (parts add up per group).
fn cart_line_breaks(lines: &[LineView], tiers: &[&Applied]) -> J {
    let mut out: Vec<(String, J)> = vec![];
    for g in tiers.iter().flat_map(|t| t.tier_groups.iter().flatten()) {
        let Some(tier) = g.tier.as_ref().filter(|_| g.amount > 0.0) else { continue };
        let ids: HashSet<&str> = g.product_ids.iter().map(String::as_str).collect();
        let mine: Vec<&LineView> = lines.iter().filter(|l| ids.contains(l.product.to_string().as_str())).collect();
        // Whole rupees stay whole on every line, as on the tier cards.
        let unit = if g.amount % 100.0 == 0.0 { 100.0 } else { 1.0 };
        let shares = allocate_paise(g.amount / unit, &mine.iter().map(|l| l.line_paise as f64).collect::<Vec<_>>());
        for (i, l) in mine.iter().enumerate() {
            let v = J::Obj(vec![
                ("items".into(), J::Num(g.items)),
                ("percent".into(), percent_of(tier)),
                ("savedPaise".into(), J::Num(shares.get(i).copied().unwrap_or(0.0) * unit)),
                ("groupSavedPaise".into(), J::Num(g.amount)),
            ]);
            let key = l.id.to_string();
            // A JS object keeps a key's first place when it is set again.
            match out.iter_mut().find(|(k, _)| *k == key) {
                Some(slot) => slot.1 = v,
                None => out.push((key, v)),
            }
        }
    }
    J::Obj(out)
}

/// `cartNudge`: the nearest next tier the stock still allows (needed, product, percent, amount).
fn cart_nudge(lines: &[LineView], nudges: &[TierNudge]) -> Option<Vec<(String, J)>> {
    for n in nudges {
        let ids: HashSet<&str> = n.product_ids.iter().map(String::as_str).collect();
        let mine: Vec<&LineView> = lines.iter().filter(|l| ids.contains(l.product.to_string().as_str())).collect();
        let room: i64 = mine.iter().map(|l| if l.preorder { 0 } else { (l.available - l.quantity).max(0) }).sum();
        if (room as f64) < n.needed {
            continue;
        }
        let mut titles: Vec<&str> = vec![];
        for l in &mine {
            if !titles.contains(&l.product_title.as_str()) {
                titles.push(&l.product_title);
            }
        }
        return Some(vec![
            ("needed".into(), J::Num(n.needed)),
            ("product".into(), if titles.len() == 1 { J::Str(titles[0].to_string()) } else { J::Null }),
            ("percent".into(), percent_of(&n.tier)),
            ("amountPaise".into(), J::Num(n.amount)),
        ]);
    }
    None
}

/// `cartDiscountView(cart, contact)`. `me`: the signed-in shopper's email (Some(None) signed in
/// without one), None for a guest.
pub async fn cart_discount_view(tx: &WTx<'_>, cart: Uuid, contact: Option<&Contact>, me: Option<Option<String>>) -> Result<View, AnyErr> {
    let rows = tx.query("select discount_code from cart where id = $1", &[&cart]).await?;
    let Some(row) = rows.first() else { return Ok(View::Fallback("cart not found")) };
    let code: Option<String> = row.get::<_, Option<String>>(0).filter(|c| !c.is_empty());
    let gift_needs = super::super::deals::cart_gift_needs(tx, cart).await?;
    let me_email = me.clone().flatten();
    let known = match contact {
        Some(c) => {
            let s = Shopper { email: me_email.clone().or_else(|| c.email.clone()), phone: c.phone.clone(), state_code: None };
            Some(discounts::resolve_cart_discount(tx, cart, code.as_deref(), &s).await?)
        }
        None => None,
    };
    let found = match known {
        Some(k) if k.code_rejected.is_none() => k,
        _ => discounts::resolve_cart_discount(tx, cart, code.as_deref(), &Shopper { email: me_email, phone: None, state_code: None }).await?,
    };
    let tiers = discounts::tiered_parts(found.outcome.as_ref());
    let show = if !tiers.is_empty() || !found.nudges.is_empty() {
        let apps: Option<Value> = tx.query("select apps from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
        Some(breaks_settings(apps.as_ref()))
    } else {
        None
    };
    let lines = if show.is_some() { tier::cart_lines_view(tx, cart).await? } else { vec![] };
    let tier_nudge = match show {
        Some(s) if s.cart_nudge => cart_nudge(&lines, &found.nudges),
        _ => None,
    };
    // A free gift that left the cart below its tier: "Add N more to get your free gift".
    let gift_needed = gift_needs.iter().copied().min();
    let nudge = match gift_needed {
        None => tier_nudge.map_or(J::Null, J::Obj),
        Some(g) => {
            let mut o = tier_nudge.unwrap_or_else(|| {
                vec![("needed".into(), J::Num(0.0)), ("product".into(), J::Null), ("percent".into(), J::Null), ("amountPaise".into(), J::Num(0.0))]
            });
            o.push(("giftNeeded".into(), J::Num(g as f64)));
            J::Obj(o)
        }
    };
    let rejected = found.code_rejected.map_or(J::Null, |r| J::Str(r.into()));
    let Some(o) = found.outcome.as_ref() else {
        return Ok(View::Answer(if found.code_rejected.is_some() || !matches!(nudge, J::Null) {
            J::Obj(vec![
                ("label".into(), J::Str(String::new())),
                ("code".into(), J::Null),
                ("amountPaise".into(), J::Num(0.0)),
                ("freeShipping".into(), J::Bool(false)),
                ("codeRejected".into(), rejected),
                ("nudge".into(), nudge),
            ])
        } else {
            J::Null
        }));
    };
    let shown_code = o.rule.code.clone();
    // A code shows as typed, with the deals it adds up with; an automatic discount by its title.
    let label = match shown_code.as_deref().filter(|c| !c.is_empty()) {
        Some(c) => {
            let mut parts = vec![c.to_string()];
            for t in &tiers {
                if !parts[1..].contains(&t.rule.title) {
                    parts.push(t.rule.title.clone());
                }
            }
            parts.join(" + ")
        }
        None => o.label.clone(),
    };
    let mut out = vec![
        ("label".into(), J::Str(label)),
        ("code".into(), shown_code.map_or(J::Null, J::Str)),
        ("amountPaise".into(), J::Num(o.amount)),
        ("freeShipping".into(), J::Bool(o.free_shipping)),
        ("codeRejected".into(), rejected),
    ];
    if show.is_some_and(|s| s.cart_chip) {
        out.push(("breaks".into(), cart_line_breaks(&lines, &tiers)));
    }
    out.push(("nudge".into(), nudge));
    Ok(View::Answer(J::Obj(out)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn settings_parse_like_zod() {
        let on = BreaksSettings { cart_chip: true, cart_nudge: true };
        assert_eq!(breaks_settings(None), on);
        assert_eq!(breaks_settings(Some(&json!({"installed": ["quantity-breaks"]}))), on);
        assert_eq!(
            breaks_settings(Some(&json!({"installed": [], "settings": {"quantity-breaks": {"cartChip": false}}}))),
            BreaksSettings { cart_chip: false, cart_nudge: true }
        );
        // A bad switch, a bad apps row, settings that are not an object: defaults.
        assert_eq!(breaks_settings(Some(&json!({"settings": {"quantity-breaks": {"cartChip": "no", "cartNudge": false}}}))), on);
        assert_eq!(breaks_settings(Some(&json!({"installed": [""], "settings": {"quantity-breaks": {"cartNudge": false}}}))), on);
        assert_eq!(breaks_settings(Some(&json!({"settings": null}))), on);
        assert_eq!(breaks_settings(Some(&json!({"settings": {"quantity-breaks": {"cartNudge": false}}}))), BreaksSettings { cart_chip: true, cart_nudge: false });
    }
}
