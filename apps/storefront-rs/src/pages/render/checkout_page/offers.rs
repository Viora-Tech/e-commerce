//! The EMI & pay later app's config as the checkout page gets it (`emiOffers`, an
//! `EmiOffersConfig` from `@commerce/plugin-emi/offer-for`), read into the product page's `Emi`
//! so the payment step's plans line (`emi::line`) and the summary's monthly amount
//! (`emi::cheapest_monthly`) are the ones the cart and product page already draw.
//!
//! Strict: a field in a shape `emiOfferFor` might read differently (a fraction where Rust keeps
//! whole paise, an unknown provider, a string where a number goes) is `Err`, and the page hands
//! back with `checkout-page:emi-shape`. Only what the line and its amount use is read; the
//! sheet's display words (`offersText`, `securedBy`, ...) are not drawn in the server HTML.

use super::super::main_product::emi::{Emi, Provider};
use serde_json::{Map, Value as Json};

type Shape<T> = Result<T, ()>;

fn obj(v: &Json) -> Shape<&Map<String, Json>> {
    v.as_object().ok_or(())
}

/// A whole number (`1` or `1.0`), or Err.
fn whole(v: &Json) -> Shape<i64> {
    let f = v.as_f64().ok_or(())?;
    (f.is_finite() && f.fract() == 0.0 && f.abs() < 9e15).then_some(f as i64).ok_or(())
}

fn finite(v: &Json) -> Shape<f64> {
    v.as_f64().filter(|f| f.is_finite()).ok_or(())
}

/// Absent or null is None; `0` is kept (the offer reads it as "no minimum", as JS's `&&` does).
fn opt_whole(o: &Map<String, Json>, k: &str) -> Shape<Option<i64>> {
    match o.get(k) {
        None | Some(Json::Null) => Ok(None),
        Some(v) => whole(v).map(Some),
    }
}

fn opt_bool(o: &Map<String, Json>, k: &str) -> Shape<bool> {
    match o.get(k) {
        None | Some(Json::Null) => Ok(false),
        Some(Json::Bool(b)) => Ok(*b),
        Some(_) => Err(()),
    }
}

fn provider(v: &Json) -> Shape<Provider> {
    let o = obj(v)?;
    let min = opt_whole(o, "minPaise")?;
    match o.get("id").and_then(Json::as_str) {
        Some("cashfree") => Ok(Provider { id: "cashfree", ..Default::default() }),
        Some("razorpay") => {
            let key = match o.get("razorpayKeyId") {
                None | Some(Json::Null) => None,
                Some(Json::String(k)) => Some(k.clone()),
                Some(_) => return Err(()),
            };
            let banks = match o.get("banks") {
                None | Some(Json::Null) => None,
                Some(Json::Array(list)) => Some(
                    list.iter()
                        .map(|b| {
                            let b = obj(b)?;
                            let code = b.get("code").and_then(Json::as_str).ok_or(())?.to_string();
                            let min = finite(b.get("minAmountPaise").ok_or(())?)?;
                            let plans = b
                                .get("plans")
                                .and_then(Json::as_array)
                                .ok_or(())?
                                .iter()
                                .map(|p| {
                                    let p = obj(p)?;
                                    Ok((whole(p.get("months").ok_or(())?)?, finite(p.get("ratePct").ok_or(())?)?))
                                })
                                .collect::<Shape<Vec<(i64, f64)>>>()?;
                            // `Math.min(...[])` is Infinity in JS: a bank with no plan is not drawn here.
                            if plans.is_empty() || plans.iter().any(|(m, _)| *m <= 0) {
                                return Err(());
                            }
                            Ok((code, min, plans))
                        })
                        .collect::<Shape<Vec<_>>>()?,
                ),
                Some(_) => return Err(()),
            };
            Ok(Provider { id: "razorpay", min, key, banks, ..Default::default() })
        }
        Some("snapmint") => {
            let terms = match o.get("terms") {
                None | Some(Json::Null) => None,
                Some(Json::Array(list)) => Some(
                    list.iter()
                        .map(|t| {
                            let t = obj(t)?;
                            let f = |k: &str| finite(t.get(k).ok_or(())?);
                            Ok([f("months")?, f("downPaymentPercent")?, f("instalmentPercent")?, f("minRupees")?, f("maxRupees")?])
                        })
                        .collect::<Shape<Vec<[f64; 5]>>>()?,
                ),
                Some(_) => return Err(()),
            };
            // Rust groups plans by whole months.
            if terms.as_ref().is_some_and(|t| t.iter().any(|x| x[0].fract() != 0.0)) {
                return Err(());
            }
            Ok(Provider { id: "snapmint", min, fee: opt_bool(o, "fee")?, terms, ..Default::default() })
        }
        Some("velocity") => {
            let parts = whole(o.get("parts").ok_or(())?)?;
            if parts <= 0 {
                return Err(());
            }
            Ok(Provider { id: "velocity", parts: Some(parts), min, max: opt_whole(o, "maxPaise")?, fee: opt_bool(o, "fee")?, ..Default::default() })
        }
        _ => Err(()),
    }
}

/// The page's `emiOffers` prop: None when it is null or absent (no line), Err for a shape Rust
/// is unsure of.
pub fn config(v: Option<&Json>) -> Shape<Option<Emi>> {
    let o = match v {
        None | Some(Json::Null) => return Ok(None),
        Some(v) => obj(v)?,
    };
    let min = whole(o.get("minPricePaise").ok_or(())?)?;
    let providers = o.get("providers").and_then(Json::as_array).ok_or(())?.iter().map(provider).collect::<Shape<Vec<_>>>()?;
    let (no_cost_months, credit, debit) = match o.get("display") {
        None | Some(Json::Null) => (vec![], true, true),
        Some(d) => {
            let d = obj(d)?;
            let months = match d.get("noCostMonths") {
                None | Some(Json::Null) => vec![],
                Some(Json::Array(a)) => a.iter().map(whole).collect::<Shape<Vec<_>>>()?,
                Some(_) => return Err(()),
            };
            let (credit, debit) = match d.get("cardKinds") {
                None | Some(Json::Null) => (true, true),
                Some(k) => {
                    let k = obj(k)?;
                    match (k.get("credit"), k.get("debit")) {
                        (Some(Json::Bool(c)), Some(Json::Bool(d))) => (*c, *d),
                        _ => return Err(()),
                    }
                }
            };
            (months, credit, debit)
        }
    };
    Ok(Some(Emi {
        title: String::new(),
        min,
        providers,
        offers_text: None,
        secured_by: true,
        show_down_payment: true,
        later_at_payment: false,
        no_cost_months,
        credit,
        debit,
        widget_src: None,
        deals: None,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_config_and_doubts_odd_shapes() {
        assert_eq!(config(None), Ok(None));
        assert_eq!(config(Some(&Json::Null)), Ok(None));
        let e = config(Some(&json!({
            "minPricePaise": 100000,
            "providers": [
                { "id": "razorpay", "razorpayKeyId": "rzp_live_x", "banks": [{ "code": "HDFC", "minAmountPaise": 300000, "plans": [{ "months": 3, "ratePct": 15 }] }], "minPaise": 300000 },
                { "id": "snapmint", "terms": null, "minPaise": 100000, "fee": true },
                { "id": "velocity", "parts": 4, "minPaise": null, "maxPaise": 2000000 },
                { "id": "cashfree" }
            ],
            "display": { "noCostMonths": [3], "cardKinds": { "credit": true, "debit": false } }
        })))
        .unwrap()
        .unwrap();
        assert_eq!(e.min, 100000);
        assert_eq!(e.providers.iter().map(|p| p.id).collect::<Vec<_>>(), ["razorpay", "snapmint", "velocity", "cashfree"]);
        assert_eq!(e.providers[0].banks.as_ref().unwrap()[0], ("HDFC".to_string(), 300000.0, vec![(3, 15.0)]));
        assert!(e.providers[1].fee && e.providers[1].terms.is_none());
        assert_eq!((e.providers[2].parts, e.providers[2].max), (Some(4), Some(2000000)));
        assert_eq!((e.no_cost_months.clone(), e.credit, e.debit), (vec![3], true, false));
        for bad in [
            json!("on"),
            json!({ "providers": [] }),
            json!({ "minPricePaise": 1000.5, "providers": [] }),
            json!({ "minPricePaise": 0, "providers": [{ "id": "paytm" }] }),
            json!({ "minPricePaise": 0, "providers": [{ "id": "velocity" }] }),
            json!({ "minPricePaise": 0, "providers": [{ "id": "razorpay", "minPaise": "3000" }] }),
            json!({ "minPricePaise": 0, "providers": [{ "id": "snapmint", "terms": [{ "months": 3 }] }] }),
            json!({ "minPricePaise": 0, "providers": [], "display": { "cardKinds": { "credit": true } } }),
        ] {
            assert_eq!(config(Some(&bad)), Err(()), "{bad}");
        }
    }
}
