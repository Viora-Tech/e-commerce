//! A page's Liquid globals as engine values: `createPageContext` (core
//! `theme-import/page-context.ts`) over the Rust page data. The drop globals (`collections`,
//! `all_products`, `linklists`, `blogs`, `pages`, `metaobjects`, `shop.metafields`, `search`) and
//! the page's own product / collection / page / blog / article come from
//! `liquid::drops::globals::resource_globals` (the real lazy drops, which read the request's
//! `DataCache` as the theme asks); this file adds the rest (`shop`, `request`, `cart`...).

use crate::liquid::theme::lazy_data::json_value;
use crate::liquid::value::{Obj, Value};
use crate::pages::data::drops;
use crate::pages::data::localization::{currency_symbol, liquid_localization, LiquidMarket};
use crate::pages::data::model::{CartData, PolicyData, ShopData};
use serde_json::json;

/// What the page is about: its template and request.
pub struct PageAbout<'a> {
    pub template: &'a str,
    pub path: &'a str,
    pub host: &'a str,
    pub origin: &'a str,
    pub theme_id: &'a str,
    pub market: Option<&'a LiquidMarket>,
    pub payment_types: &'a [String],
}

/// What the globals are built from, loaded before the first render.
pub struct Loaded<'a> {
    pub shop: &'a ShopData,
    pub cart: &'a CartData,
    pub currency: &'a str,
    pub money_format: Option<&'a str>,
    pub settings: Value,
    /// `customerDrop` of the signed-in shopper, or nil.
    pub customer: Value,
}

fn policy(p: &PolicyData) -> Value {
    json_value(&json!({ "id": p.kind, "handle": p.kind, "title": p.title, "url": p.url }))
}

/// `cartDrop`.
fn cart_value(cart: &CartData, currency: &str) -> Value {
    let items: Vec<serde_json::Value> = cart
        .items
        .iter()
        .map(|i| {
            let id = drops::numeric_id(&i.variant_id.to_string());
            json!({
                "id": id, "key": i.variant_id.to_string(), "quantity": i.quantity, "title": i.title,
                "price": i.price, "final_price": i.price, "original_price": i.price,
                "line_price": i.line_price, "final_line_price": i.line_price, "original_line_price": i.line_price,
                "variant_id": id, "product": null, "variant": { "title": i.variant_title },
                "image": drops::image_or_null(i.image.as_ref()), "url": i.url,
                "properties": {}, "discounts": [], "line_level_discount_allocations": [],
                "selling_plan_allocation": null, "unit_price_measurement": null,
            })
        })
        .collect();
    json_value(&json!({
        "item_count": cart.item_count, "total_price": cart.total_price, "items_subtotal_price": cart.total_price,
        "original_total_price": cart.total_price, "total_discount": 0, "total_weight": 0,
        "currency": { "iso_code": currency, "symbol": currency_symbol(currency) },
        "note": "", "attributes": {}, "cart_level_discount_applications": [], "discount_applications": [],
        "requires_shipping": cart.item_count > 0, "empty": cart.item_count == 0, "items": items,
    }))
}

/// The page's globals (`createPageContext`), without the resource globals (`resource`).
/// `drop_globals`: what `resource_globals` returned; its `shop_metafields` goes to
/// `shop.metafields`, its resource keys (`product`, `handle`, `page_title`...) come last.
pub fn page_globals(about: &PageAbout, l: &Loaded, drop_globals: &Obj) -> Obj {
    let market = about.market.cloned().unwrap_or_default();
    let loc = liquid_localization(&market, &l.shop.currency);
    let money = l.money_format.map(str::to_string).unwrap_or_else(|| "₹{{amount}}".into());
    let of = |t: &str| l.shop.policies.iter().find(|p| p.kind == t).map(policy).unwrap_or(Value::Null);
    let dg = |k: &str| drop_globals.get(k).cloned().unwrap_or(Value::Null);
    let metaobjects = dg("metaobjects");
    let mut shop = Obj::new();
    let s = |v: &str| Value::from(v);
    shop.insert("name", s(&l.shop.name));
    shop.insert("email", s(&l.shop.email));
    shop.insert("phone", s(&l.shop.phone));
    shop.insert("domain", s(&l.shop.domain));
    shop.insert("permanent_domain", s(&l.shop.domain));
    shop.insert("url", s(&l.shop.url));
    shop.insert("secure_url", s(&l.shop.url));
    shop.insert("currency", s(&l.shop.currency));
    shop.insert("money_format", s(&money));
    shop.insert("money_with_currency_format", Value::from(format!("{money} {}", l.currency)));
    shop.insert("description", s(&l.shop.description));
    shop.insert("locale", json_value(&loc.locale["iso_code"]));
    shop.insert(
        "enabled_currencies",
        json_value(&json!([{ "iso_code": l.currency, "symbol": currency_symbol(l.currency) }])),
    );
    shop.insert("enabled_payment_types", Value::from(about.payment_types.iter().map(|p| Value::from(p.as_str())).collect::<Vec<_>>()));
    shop.insert("published_locales", json_value(&loc.published_locales));
    shop.insert("policies", Value::from(l.shop.policies.iter().map(policy).collect::<Vec<_>>()));
    for (k, t) in [
        ("privacy_policy", "privacy-policy"),
        ("refund_policy", "refund-policy"),
        ("shipping_policy", "shipping-policy"),
        ("terms_of_service", "terms-of-service"),
        ("contact_information", "contact-information"),
    ] {
        shop.insert(k, of(t));
    }
    shop.insert("customer_accounts_enabled", Value::Bool(true));
    shop.insert("customer_accounts_optional", Value::Bool(true));
    shop.insert("types", Value::from(Vec::<Value>::new()));
    shop.insert("vendors", Value::from(Vec::<Value>::new()));
    shop.insert("metafields", dg("shop_metafields"));
    shop.insert("metaobjects", metaobjects.clone());
    shop.insert("brand", json_value(&json!({ "logo": null, "colors": {}, "short_description": l.shop.description })));

    let prefixed = if market.prefix.is_empty() {
        about.path.to_string()
    } else if about.path == "/" {
        market.prefix.clone()
    } else {
        format!("{}{}", market.prefix, about.path)
    };
    let mut g = Obj::new();
    g.insert("settings", l.settings.clone());
    g.insert("shop", Value::from(shop));
    g.insert("routes", json_value(&loc.routes));
    g.insert(
        "request",
        json_value(&json!({
            "design_mode": false, "visual_preview_mode": false, "page_type": about.template, "path": about.path,
            "host": about.host, "origin": about.origin, "locale": loc.locale, "experiments": {},
        })),
    );
    g.insert("localization", json_value(&loc.localization));
    g.insert("template", json_value(&json!({ "name": about.template, "suffix": null, "directory": null })));
    g.insert("theme", json_value(&json!({ "id": about.theme_id, "name": "Imported theme", "role": "main" })));
    for k in ["collections", "all_products", "linklists", "blogs", "pages"] {
        g.insert(k, dg(k));
    }
    g.insert("metaobjects", metaobjects);
    g.insert("cart", cart_value(l.cart, l.currency));
    g.insert("customer", l.customer.clone());
    for k in ["content_for_header", "content_for_index", "powered_by_link"] {
        g.insert(k, Value::from(""));
    }
    g.insert("canonical_url", Value::from(format!("{}{prefixed}", about.origin)));
    g.insert("page_title", s(&l.shop.name));
    g.insert("page_description", s(&l.shop.description));
    g.insert("handle", Value::from(""));
    g.insert("current_page", Value::Num(1.0));
    g.insert("current_tags", Value::from(Vec::<Value>::new()));
    g.insert("search", dg("search"));
    g.insert("predictive_search", json_value(&json!({ "performed": false, "resources": {}, "terms": "" })));
    g.insert("recommendations", json_value(&json!({ "performed": false, "products": [], "products_count": 0 })));
    g.insert("additional_checkout_buttons", Value::Bool(false));
    g.insert("images", Value::from(Obj::new()));
    g.insert("scripts", Value::Null);
    // `resourceGlobals` last: the page's own record, `handle`, `page_title`.
    for (k, v) in drop_globals.iter() {
        if !matches!(&**k, "collections" | "all_products" | "linklists" | "blogs" | "pages" | "metaobjects" | "shop_metafields" | "search") {
            g.insert(k.clone(), v.clone());
        }
    }
    g
}
