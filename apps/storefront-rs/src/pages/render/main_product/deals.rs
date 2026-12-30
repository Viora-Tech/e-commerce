//! The EMI & offers app's Offers card and tab: the Rust side of `productEmiDeals`
//! (`apps/storefront/src/lib/emi-deals.ts`) with `dealDiscountsFor` / `dealsOrNull`
//! (`packages/plugin-emi/src/deals.ts`) and `productShippingHintFor` (core
//! `shipping/profiles-service.ts`). The rows to draw are worked out from these in `emi.rs`
//! (`emDeals` in `emi-draw.ts`), per variant price.
//!
//! `activeDeliveryConfig`: the Delivery options app installed and an option row that parses as
//! `loadDeliveryConfig` parses it (`delivery_db::option_row_enabled`) with `enabled` on.

use super::html::js_trim;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::Value as Json;
use uuid::Uuid;

const HOME: &str = "IN";
const REST_OF_WORLD: &str = "*";
const DELIVERY_OPTIONS_APP_ID: &str = "delivery-options";

/// `EmiDealDiscount`.
#[derive(Clone, Debug, PartialEq)]
pub struct DealDiscount {
    pub code: Option<String>,
    /// `percent` (basis points), `fixed` (paise) or `free_shipping`.
    pub method: String,
    pub value: f64,
    pub min_subtotal: Option<f64>,
    pub min_quantity: Option<f64>,
}

/// `EmiDeals`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Deals {
    /// The store's UPI discount: `fixed` or `percent`, and its (negative) value.
    pub upi: Option<(String, f64)>,
    /// Bank or card offers: title and detail ('' for none).
    pub bank_offers: Vec<(String, String)>,
    pub discounts: Vec<DealDiscount>,
    /// `charged`, `freeAbovePaise`.
    pub shipping: Option<(bool, Option<f64>)>,
}

/// The app's `offers` settings after Zod (`EmiDealsSettingsSchema`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DealSettings {
    pub payment: bool,
    pub bank_offers: Vec<(String, String)>,
    pub discounts: bool,
    pub code_ids: Vec<String>,
    pub free_shipping: bool,
}

/// A `discount` row as `dealDiscountsFor` reads it; `in_time` is "started and not ended".
#[derive(Clone, Debug, Default)]
pub struct Row {
    pub id: String,
    pub kind: String,
    pub code: Option<String>,
    pub kind_type: String,
    pub method: String,
    pub value: f64,
    pub applies_to: String,
    pub applies_to_ids: Vec<String>,
    pub product_values: Option<Json>,
    pub min_subtotal: Option<f64>,
    pub min_quantity: Option<f64>,
    pub goal_below: Option<f64>,
    pub eligibility: String,
    pub usage_limit: Option<f64>,
    pub used: f64,
    pub status: String,
    pub managed_by: Option<String>,
    pub in_time: bool,
}

fn simple_type(t: &str) -> bool {
    matches!(t, "products" | "order" | "shipping")
}

/// `dealDiscountsFor`: picked codes in the merchant's order, then automatic ones.
pub fn discounts_for(rows: &[Row], product: &str, collections: &[String], code_ids: &[String]) -> Vec<DealDiscount> {
    let shown = |d: &Row| -> Option<DealDiscount> {
        if d.kind == "code" && (d.code.as_deref().is_none_or(str::is_empty) || !code_ids.contains(&d.id)) {
            return None;
        }
        if d.kind == "automatic" && d.managed_by.as_deref().is_some_and(|m| !m.is_empty()) {
            return None;
        }
        if !simple_type(&d.kind_type) || d.goal_below.is_some() || d.eligibility != "all" {
            return None;
        }
        let live = d.status == "active" && d.in_time && d.usage_limit.is_none_or(|l| d.used < l);
        let reaches = match d.applies_to.as_str() {
            "all" => true,
            "products" => d.applies_to_ids.iter().any(|i| i == product),
            _ => d.applies_to_ids.iter().any(|i| collections.contains(i)),
        };
        if !live || !reaches {
            return None;
        }
        // `valueFor`: a per-product amount when the discount has one.
        let own = (d.applies_to == "products" && d.method != "free_shipping").then_some(d.product_values.as_ref()).flatten().and_then(Json::as_object);
        let value = match own {
            Some(o) if !o.is_empty() => match o.get(product).and_then(Json::as_f64) {
                Some(v) if v > 0.0 => v,
                _ => return None,
            },
            _ => d.value,
        };
        Some(DealDiscount {
            code: if d.kind == "code" { d.code.clone() } else { None },
            method: d.method.clone(),
            value,
            min_subtotal: d.min_subtotal,
            min_quantity: d.min_quantity,
        })
    };
    let codes = code_ids.iter().filter_map(|id| rows.iter().find(|d| &d.id == id && d.kind == "code"));
    let automatic = rows.iter().filter(|d| d.kind == "automatic");
    codes.chain(automatic).filter_map(shown).collect()
}

const DISCOUNTS: &str = r#"select "id", "kind", "code", "type", "method", "value", "applies_to", "applies_to_ids", "product_values", "min_subtotal_paise", "min_quantity", "goal_below", "customer_eligibility", "usage_limit", "used_count", "status", "managed_by", ("starts_at" is null or "starts_at" <= now()) and ("ends_at" is null or "ends_at" >= now()) from "discount" where ("kind" = 'automatic' and "status" = 'active' and "managed_by" is null) or ("kind" = 'code' and "id" = any($1)) limit 2000"#;

/// `candidateDiscounts`.
async fn candidates(tx: &Tx<'_>, code_ids: &[String]) -> Result<Vec<Row>, AnyErr> {
    let ids: Vec<Uuid> = code_ids.iter().filter_map(|s| Uuid::parse_str(s).ok()).collect();
    let rows = tx.query(DISCOUNTS, &[&ids]).await?;
    let num = |v: Option<i32>| v.map(f64::from);
    Ok(rows
        .iter()
        .map(|r| Row {
            id: r.get::<_, Uuid>(0).to_string(),
            kind: r.get(1),
            code: r.get(2),
            kind_type: r.get(3),
            method: r.get(4),
            value: f64::from(r.get::<_, i32>(5)),
            applies_to: r.get(6),
            applies_to_ids: r
                .get::<_, Option<Json>>(7)
                .and_then(|v| v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()))
                .unwrap_or_default(),
            product_values: r.get(8),
            min_subtotal: num(r.get(9)),
            min_quantity: num(r.get(10)),
            goal_below: num(r.get(11)),
            eligibility: r.get(12),
            usage_limit: num(r.get(13)),
            used: f64::from(r.get::<_, i32>(14)),
            status: r.get(15),
            managed_by: r.get(16),
            in_time: r.get::<_, Option<bool>>(17).unwrap_or(false),
        })
        .collect())
}

async fn product_collections(tx: &Tx<'_>, product: Uuid) -> Result<Vec<String>, AnyErr> {
    let rows = tx.query(r#"select "collection_id" from "collection_product" where "product_id" = $1 limit 5000"#, &[&product]).await?;
    Ok(rows.iter().map(|r| r.get::<_, Uuid>(0).to_string()).collect())
}

/// A zone as the free-shipping hint reads it: its profile, countries and free-above rates.
#[derive(Clone, Debug)]
pub struct HintZone {
    pub profile: Option<String>,
    pub countries: Vec<String>,
    /// `free_above_paise` of each rate not priced by weight.
    pub free: Vec<Option<f64>>,
}

/// `zonesForMarkets`.
pub fn zones_for_markets(zones: Vec<HintZone>, selling: Option<&[String]>) -> Vec<HintZone> {
    let Some(sell) = selling else { return zones };
    zones
        .into_iter()
        .filter_map(|z| {
            let codes: Vec<String> = if z.countries.iter().any(|c| c == REST_OF_WORLD) {
                sell.to_vec()
            } else {
                z.countries.iter().filter(|c| sell.contains(&js_trim(c).to_uppercase())).cloned().collect()
            };
            (!codes.is_empty()).then_some(HintZone { countries: codes, ..z })
        })
        .collect()
}

/// `freeShippingThreshold`: zones in India only; null when one of them has no free rate.
pub fn free_threshold(zones: &[&HintZone]) -> Option<f64> {
    let domestic: Vec<&&HintZone> = zones.iter().filter(|z| if z.countries.is_empty() { true } else { z.countries.iter().any(|c| c == HOME) }).collect();
    if domestic.is_empty() {
        return None;
    }
    let mut threshold = 0.0_f64;
    for z in domestic {
        let free: Vec<f64> = z.free.iter().flatten().copied().collect();
        if free.is_empty() {
            return None;
        }
        threshold = threshold.max(free.iter().copied().fold(f64::INFINITY, f64::min));
    }
    Some(threshold)
}

/// `profilesFreeShippingThreshold` over (profile id, its zones), `general` the default's id.
pub fn profiles_threshold(profiles: &[(String, Vec<&HintZone>)], general: &str, ids: &[String]) -> Option<f64> {
    let wanted: Vec<String> = if ids.is_empty() { vec![general.to_string()] } else { ids.to_vec() };
    let mut threshold = 0.0_f64;
    for id in &wanted {
        let profile = profiles.iter().find(|p| &p.0 == id).or_else(|| profiles.iter().find(|p| p.0 == general));
        let own = profile.and_then(|p| free_threshold(&p.1))?;
        threshold = threshold.max(own);
    }
    Some(threshold)
}

/// Whose lines the free-shipping hint reads: one product's variants (`productShippingHintFor`)
/// or a cart's lines (`cartShippingHintFor`).
#[derive(Clone, Copy, Debug)]
pub enum HintFor {
    Product(Uuid),
    Cart(Uuid),
}

/// `shippingHint`: null under the Delivery options app (the cart page reads that as
/// `{ charged: true, freeAbovePaise: null }`), else `productShippingHintFor` /
/// `cartShippingHintFor`.
pub async fn shipping_hint(tx: &Tx<'_>, installed: &[String], of: HintFor) -> Result<Option<(bool, Option<f64>)>, AnyErr> {
    if installed.iter().any(|a| a == DELIVERY_OPTIONS_APP_ID) {
        let rows = tx.query(r#"select "config", "name" from "delivery_option" limit 500"#, &[]).await?;
        let on = |r: &tokio_postgres::Row| crate::actions::checkout::delivery_db::option_row_enabled(&r.get::<_, Option<Json>>(0).unwrap_or(Json::Null), &r.get::<_, String>(1));
        if rows.iter().any(on) {
            return Ok(None);
        }
    }
    // `loadRateProfiles`: the profiles (General first when none is the default), their zones.
    let prows = tx.query(r#"select "id", "is_default" from "shipping_profile" limit 500"#, &[]).await?;
    let mut profiles: Vec<(String, bool)> = prows.iter().map(|r| (r.get::<_, Uuid>(0).to_string(), r.get(1))).collect();
    if !profiles.iter().any(|p| p.1) {
        profiles.insert(0, (String::new(), true));
    }
    let general = profiles.iter().find(|p| p.1).map(|p| p.0.clone()).unwrap_or_default();
    let zrows = tx.query(r#"select "id", "profile_id", "country_codes" from "shipping_zone" order by "position" asc, "id" asc limit 2000"#, &[]).await?;
    let zone_ids: Vec<Uuid> = zrows.iter().map(|r| r.get(0)).collect();
    let rrows = if zone_ids.is_empty() {
        vec![]
    } else {
        tx.query(r#"select "zone_id", "condition", "free_above_paise" from "shipping_rate" where "zone_id" = any($1) order by "position" asc, "id" asc limit 20000"#, &[&zone_ids]).await?
    };
    let srows = tx.query(r#"select "market_region"."country_code", "market"."enabled" from "market" left join "market_region" on "market_region"."market_id" = "market"."id" limit 5000"#, &[]).await?;
    let selling: Option<Vec<String>> = (!srows.is_empty()).then(|| {
        let mut set = vec![HOME.to_string()];
        for r in &srows {
            let (c, on): (Option<String>, bool) = (r.get(0), r.get(1));
            if let Some(c) = c.filter(|c| on && !c.is_empty()) {
                if !set.contains(&c) {
                    set.push(c);
                }
            }
        }
        set
    });
    let listed: Vec<HintZone> = zrows
        .iter()
        .map(|z| {
            let id: Uuid = z.get(0);
            HintZone {
                profile: z.get::<_, Option<Uuid>>(1).map(|u| u.to_string()),
                countries: z.get(2),
                free: rrows
                    .iter()
                    .filter(|r| r.get::<_, Uuid>(0) == id && r.get::<_, Option<String>>(1).as_deref() != Some("weight"))
                    .map(|r| r.get::<_, Option<i32>>(2).map(f64::from))
                    .collect(),
            }
        })
        .collect();
    let zones = zones_for_markets(listed, selling.as_deref());
    let by_profile: Vec<(String, Vec<&HintZone>)> = profiles
        .iter()
        .map(|(id, _)| (id.clone(), zones.iter().filter(|z| z.profile.clone().unwrap_or_else(|| general.clone()) == *id).collect()))
        .collect();
    if !by_profile.iter().any(|p| !p.1.is_empty()) {
        return Ok(Some((false, None)));
    }
    // (variant, product, gift card, requires shipping) of each line.
    let lines = match of {
        HintFor::Product(product) => {
            tx.query(
                r#"select "variant"."id", "variant"."product_id", "product"."is_gift_card", "variant"."requires_shipping" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."product_id" = $1 limit 500"#,
                &[&product],
            )
            .await?
        }
        HintFor::Cart(cart) => {
            tx.query(
                r#"select "cart_line"."variant_id", "variant"."product_id", "product"."is_gift_card", "variant"."requires_shipping" from "cart_line" inner join "variant" on "variant"."id" = "cart_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where "cart_line"."cart_id" = $1 limit 500"#,
                &[&cart],
            )
            .await?
        }
    };
    let shipped: Vec<(Uuid, Uuid)> = lines.iter().filter(|r| !r.get::<_, bool>(2) && r.get::<_, Option<bool>>(3) != Some(false)).map(|r| (r.get(0), r.get(1))).collect();
    if !lines.is_empty() && shipped.is_empty() {
        return Ok(Some((false, None)));
    }
    // `lineProfiles`: the variant's own placement, then the product's, then General.
    let mut ids: Vec<String> = vec![];
    if !shipped.is_empty() {
        let products: Vec<Uuid> = shipped.iter().map(|s| s.1).collect();
        let variants: Vec<Uuid> = shipped.iter().map(|s| s.0).collect();
        let by_product = tx.query(r#"select "product_id", "profile_id" from "shipping_profile_product" where "product_id" = any($1) limit 5000"#, &[&products]).await?;
        let by_variant = tx.query(r#"select "variant_id", "profile_id" from "shipping_profile_variant" where "variant_id" = any($1) limit 5000"#, &[&variants]).await?;
        for (v, p) in &shipped {
            let own = by_variant.iter().rev().find(|r| r.get::<_, Uuid>(0) == *v).map(|r| r.get::<_, Uuid>(1).to_string());
            let product_profile = by_product.iter().rev().find(|r| r.get::<_, Uuid>(0) == *p).map(|r| r.get::<_, Uuid>(1).to_string());
            let id = own.or(product_profile).unwrap_or_else(|| general.clone());
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
    }
    Ok(Some((true, profiles_threshold(&by_profile, &general, &ids))))
}

/// `productEmiDeals`: null when nothing shows (`dealsOrNull`).
pub async fn product_deals(
    tx: &Tx<'_>,
    s: &DealSettings,
    product: Uuid,
    installed: &[String],
    upi: Option<(&str, f64)>,
) -> Result<Option<Deals>, AnyErr> {
    if !s.payment && !s.discounts && !s.free_shipping {
        return Ok(None);
    }
    let (rows, collections) = if s.discounts { (candidates(tx, &s.code_ids).await?, product_collections(tx, product).await?) } else { (vec![], vec![]) };
    let shipping = if s.free_shipping { shipping_hint(tx, installed, HintFor::Product(product)).await? } else { None };
    let deals = Deals {
        upi: upi.filter(|u| s.payment && u.1 < 0.0).map(|(k, v)| (k.to_string(), v)),
        bank_offers: if s.payment { s.bank_offers.clone() } else { vec![] },
        discounts: discounts_for(&rows, &product.to_string(), &collections, &s.code_ids),
        shipping,
    };
    let any = deals.upi.is_some() || !deals.bank_offers.is_empty() || !deals.discounts.is_empty() || deals.shipping.is_some();
    Ok(any.then_some(deals))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn row(id: &str, kind: &str) -> Row {
        Row {
            id: id.into(),
            kind: kind.into(),
            code: (kind == "code").then(|| format!("C{id}")),
            kind_type: "order".into(),
            method: "percent".into(),
            value: 1000.0,
            applies_to: "all".into(),
            eligibility: "all".into(),
            status: "active".into(),
            in_time: true,
            ..Default::default()
        }
    }

    #[test]
    fn discounts_like_deal_discounts_for() {
        let mut gift = row("g", "automatic");
        gift.kind_type = "gift".into();
        let mut app = row("m", "automatic");
        app.managed_by = Some("cart-drawer".into());
        let mut used = row("u", "automatic");
        used.usage_limit = Some(3.0);
        used.used = 3.0;
        let mut ended = row("e", "automatic");
        ended.in_time = false;
        let mut some = row("s", "automatic");
        some.eligibility = "segments".into();
        let mut coll = row("k", "automatic");
        coll.applies_to = "collections".into();
        coll.applies_to_ids = vec!["c2".into()];
        let mut own = row("o", "automatic");
        own.applies_to = "products".into();
        own.applies_to_ids = vec!["p1".into()];
        own.product_values = Some(json!({ "p1": 250 }));
        let mut other = row("x", "automatic");
        other.applies_to = "products".into();
        other.applies_to_ids = vec!["p1".into()];
        other.product_values = Some(json!({ "p9": 250 }));
        let mut goal = row("t", "automatic");
        goal.goal_below = Some(5.0);
        let rows = vec![row("a", "automatic"), row("1", "code"), row("2", "code"), gift, app, used, ended, some, coll, own, other, goal];
        let got = discounts_for(&rows, "p1", &["c2".to_string()], &["2".to_string(), "1".to_string(), "zz".to_string()]);
        let codes: Vec<Option<&str>> = got.iter().map(|d| d.code.as_deref()).collect();
        assert_eq!(codes, vec![Some("C2"), Some("C1"), None, None, None]);
        assert_eq!(got.iter().map(|d| d.value).collect::<Vec<_>>(), vec![1000.0, 1000.0, 1000.0, 1000.0, 250.0]);
        // A code the merchant did not pick never shows.
        assert!(discounts_for(&[row("1", "code")], "p1", &[], &[]).is_empty());
    }

    fn zone(profile: Option<&str>, countries: &[&str], free: &[Option<f64>]) -> HintZone {
        HintZone { profile: profile.map(str::to_string), countries: countries.iter().map(|c| c.to_string()).collect(), free: free.to_vec() }
    }

    #[test]
    fn free_shipping_thresholds() {
        let a = zone(None, &["IN"], &[Some(50_000.0), Some(30_000.0)]);
        let b = zone(None, &[], &[Some(40_000.0)]);
        let abroad = zone(None, &["AE"], &[None]);
        assert_eq!(free_threshold(&[&a, &b, &abroad]), Some(40_000.0));
        assert_eq!(free_threshold(&[&abroad]), None);
        let none = zone(None, &["IN"], &[None]);
        assert_eq!(free_threshold(&[&a, &none]), None);
        // Markets: '*' becomes the selling list; a zone left with no country drops.
        let sell = vec!["IN".to_string(), "AE".to_string()];
        let z = zones_for_markets(vec![zone(None, &["*"], &[]), zone(None, &["us"], &[]), zone(None, &[], &[])], Some(&sell));
        assert_eq!(z.len(), 1);
        assert_eq!(z[0].countries, sell);
        let p = vec![("g".to_string(), vec![&a]), ("x".to_string(), vec![&b])];
        assert_eq!(profiles_threshold(&p, "g", &[]), Some(30_000.0));
        assert_eq!(profiles_threshold(&p, "g", &["g".into(), "x".into()]), Some(40_000.0));
        assert_eq!(profiles_threshold(&p, "g", &["gone".into()]), Some(30_000.0));
    }
}

#[cfg(test)]
mod delivery_tests {
    use crate::actions::checkout::delivery_db::option_row_enabled;
    use serde_json::json;

    #[test]
    fn delivery_option_rows_as_zod_reads_them() {
        // Defaults fill in and `enabled` defaults to true.
        assert!(option_row_enabled(&json!({}), "Standard"));
        assert!(!option_row_enabled(&json!({ "enabled": false }), "Standard"));
        // Rows Zod refuses are dropped: a bad enum, a blank name.
        assert!(!option_row_enabled(&json!({ "speed": "warp" }), "Standard"));
        assert!(!option_row_enabled(&json!({}), "  "));
    }
}
