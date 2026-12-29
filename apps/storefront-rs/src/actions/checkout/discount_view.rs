//! The discount line of the checkout summary: `cartDiscountView` (apps/storefront/src/lib/
//! discount-view.ts) on the checkout's cart. The signed-in shopper (`currentCustomer`) and, once
//! typed, checkout's contact decide offers limited to customers, segments or a first order: a
//! code refused only for this contact stays (Pay names it), otherwise it is resolved again for
//! the signed-in shopper alone. A code that stopped working comes back as `codeRejected`.
//!
//! Hands back (Next does it) while the Quantity breaks app is in play, whose chips, nudges and
//! gift reminders are not ported here: a tiered discount among the code or the automatic ones, or
//! an open free-gift pick on the cart.
use crate::actions::db::WTx;
use crate::actions::discounts::{self, Shopper};
use crate::actions::zodish::J;
use crate::AnyErr;
use serde_json::Value;
use uuid::Uuid;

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

/// An open free-gift pick (`cart.deal_gifts` entry not removed).
fn open_gift(picks: Option<&Value>) -> bool {
    picks.and_then(Value::as_array).is_some_and(|a| a.iter().any(|p| p.get("removed").and_then(Value::as_bool) != Some(true)))
}

/// `cartDiscountView(cart, contact)`. `me`: the signed-in shopper's email (Some(None) signed in
/// without one), None for a guest.
pub async fn cart_discount_view(tx: &WTx<'_>, cart: Uuid, contact: Option<&Contact>, me: Option<Option<String>>) -> Result<View, AnyErr> {
    let rows = tx.query("select discount_code, deal_gifts from cart where id = $1", &[&cart]).await?;
    let Some(row) = rows.first() else { return Ok(View::Fallback("cart not found")) };
    let code: Option<String> = row.get(0);
    if open_gift(row.get::<_, Option<Value>>(1).as_ref()) {
        return Ok(View::Fallback("quantity break gift"));
    }
    let code = code.filter(|c| !c.is_empty());
    let code_rule = match code.as_deref() {
        Some(c) => discounts::find_by_code(tx, c).await?,
        None => None,
    };
    let listed = discounts::list_automatic(tx).await?;
    if code_rule.as_ref().is_some_and(|r| r.is_tiered()) || listed.iter().any(|r| r.is_tiered()) {
        return Ok(View::Fallback("quantity breaks"));
    }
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
    let rejected = found.code_rejected.map_or(J::Null, |r| J::Str(r.into()));
    let Some(o) = found.outcome else {
        return Ok(View::Answer(if found.code_rejected.is_some() {
            J::Obj(vec![
                ("label".into(), J::Str(String::new())),
                ("code".into(), J::Null),
                ("amountPaise".into(), J::Num(0.0)),
                ("freeShipping".into(), J::Bool(false)),
                ("codeRejected".into(), rejected),
                ("nudge".into(), J::Null),
            ])
        } else {
            J::Null
        }));
    };
    let shown_code = o.rule.code.clone();
    Ok(View::Answer(J::Obj(vec![
        ("label".into(), J::Str(shown_code.clone().filter(|c| !c.is_empty()).unwrap_or_else(|| o.label.clone()))),
        ("code".into(), shown_code.map_or(J::Null, J::Str)),
        ("amountPaise".into(), J::Num(o.amount)),
        ("freeShipping".into(), J::Bool(o.free_shipping)),
        ("codeRejected".into(), rejected),
        ("nudge".into(), J::Null),
    ])))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn open_gift_picks() {
        assert!(!open_gift(None));
        assert!(!open_gift(Some(&json!([]))));
        assert!(!open_gift(Some(&json!([{"dealId": "d", "removed": true}]))));
        assert!(open_gift(Some(&json!([{"dealId": "d"}]))));
        assert!(open_gift(Some(&json!([{"dealId": "d", "removed": false}]))));
    }
}
