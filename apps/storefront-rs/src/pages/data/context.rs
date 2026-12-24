//! A page's Liquid globals: `createPageContext` (core theme-import/page-context.ts) over the
//! Rust data source, printed as parity JSON. [`build`] loads the up-front data (collections,
//! cart, theme settings, pricing), then prints the globals in passes, filling the lazy reads
//! between passes, until nothing is missing.
use super::cache::DataCache;
use super::db::Tx;
use super::drops;
use super::listing::Query;
use super::localization::{currency_symbol, liquid_localization, money_format_of, LiquidMarket};
use super::model::*;
use super::pricing::{catalog_for, is_currency, market_pricing_for, MarketPricing};
use super::products::collection_list;
use super::settings::{self, ThemeSettings};
use super::source;
use super::{cart, customer, related};
use super::{AnyErr, LazyData};
use serde_json::{json, Map, Value};
use deadpool_postgres::ClientWrapper;
use uuid::Uuid;

/// What one page render is for (`LiquidRequest` plus what Next reads around it).
#[derive(Clone, Debug)]
pub struct PageRequest {
    pub store: Uuid,
    pub theme: Uuid,
    /// The template name: `index`, `product`, `collection`, `page`, `blog`, `article`, `search`,
    /// `cart`, `404`, `list-collections`.
    pub template: String,
    pub path: String,
    pub host: String,
    pub origin: String,
    /// The market from the proxy's headers (`liquidMarketFor`); None for the store's own.
    pub market: Option<LiquidMarket>,
    /// The listing's search params, for collection and search pages.
    pub listing: Option<Query>,
    /// The cart in the shopper's cookie.
    pub cart: Option<Uuid>,
    /// The shopper's session token (the `wc_customer` cookie, [`customer::token_from_cookie`]).
    pub customer_token: Option<String>,
    /// Set for Shopify's `/recommendations/products?product_id=&limit=&intent=`: the product
    /// page's context with `recommendations` filled (`renderRecommendations`).
    pub recommend: Option<Recommend>,
    pub payment_types: Vec<String>,
}

/// What a recommendations request asks for.
#[derive(Clone, Debug)]
pub struct Recommend {
    pub product: Uuid,
    pub limit: i64,
    /// `related` or `complementary`.
    pub intent: String,
}

/// Every handle the lazy globals can be asked for, so the parity JSON prints them all.
pub struct Handles {
    pub menus: Vec<String>,
    pub blogs: Vec<String>,
    pub pages: Vec<String>,
    pub metaobject_types: Vec<String>,
}

pub async fn handles(tx: &Tx<'_>) -> Result<Handles, AnyErr> {
    let col = |rows: Vec<tokio_postgres::Row>| rows.iter().map(|r| r.get::<_, String>(0)).collect::<Vec<_>>();
    Ok(Handles {
        menus: col(tx.query("select handle from navigation_menu order by handle", &[]).await?),
        blogs: col(tx.query("select handle from blog order by handle", &[]).await?),
        pages: col(tx.query("select handle from page order by handle", &[]).await?),
        metaobject_types: col(tx.query("select type from metaobject_definition order by type", &[]).await?),
    })
}

/// The data loaded before the first pass.
struct Loaded {
    cache: DataCache,
    shop: ShopData,
    cart: CartData,
    customer: Option<customer::CustomerData>,
    /// The intent and products of a recommendations request.
    recommendations: Option<(String, Vec<std::sync::Arc<ProductData>>)>,
    currency: String,
    money_format: Option<String>,
}

/// `resourceHandle`.
fn resource_handle(template: &str, path: &str) -> Option<(String, String, Option<String>)> {
    let kind = template.split('.').next().unwrap_or("");
    let prefix = match kind {
        "product" => "/products/",
        "collection" => "/collections/",
        "page" => "/pages/",
        "blog" | "article" => "/blogs/",
        _ => return None,
    };
    let rest = path.strip_prefix(prefix)?;
    let seg = |s: &str| s.split(['/', '?', '#']).next().unwrap_or("").to_string();
    let first = seg(rest);
    if first.is_empty() {
        return None;
    }
    if kind == "article" {
        let after = &rest[first.len()..];
        let second = seg(after.strip_prefix('/')?);
        if second.is_empty() {
            return None;
        }
        return Some((kind.into(), drops::percent_decode(&second)?, Some(drops::percent_decode(&first)?)));
    }
    Some((kind.into(), drops::percent_decode(&first)?, None))
}

/// One pass of the globals (`createPageContext` + the parity serializer).
fn globals(req: &PageRequest, l: &Loaded, p: &Prepared) -> Value {
    let h = &p.handles;
    let data: &dyn LazyData = &l.cache;
    let market = req.market.clone().unwrap_or_default();
    let loc = liquid_localization(&market, &l.shop.currency);
    let money = l.money_format.clone().unwrap_or_else(|| "₹{{amount}}".into());
    let policy = |p: &PolicyData| json!({ "id": p.kind, "handle": p.kind, "title": p.title, "url": p.url });
    let of = |t: &str| l.shop.policies.iter().find(|p| p.kind == t).map(policy).unwrap_or(Value::Null);
    let mut metaobjects = Map::new();
    for t in &h.metaobject_types {
        let values: Vec<Value> = data
            .metaobject_type(&drops::key_from_name(t))
            .unwrap_or_default()
            .iter()
            .map(|e| drops::metaobject(e, data))
            .collect();
        metaobjects.insert(t.clone(), json!({ "values_count": values.len(), "values": values }));
    }
    let metaobjects = Value::Object(metaobjects);
    let shop = json!({
        "name": l.shop.name,
        "email": l.shop.email,
        "phone": l.shop.phone,
        "domain": l.shop.domain,
        "permanent_domain": l.shop.domain,
        "url": l.shop.url,
        "secure_url": l.shop.url,
        "currency": l.shop.currency,
        "money_format": money,
        "money_with_currency_format": format!("{money} {}", l.currency),
        "description": l.shop.description,
        "locale": loc.locale["iso_code"],
        "enabled_currencies": [{ "iso_code": l.currency, "symbol": currency_symbol(&l.currency) }],
        "enabled_payment_types": req.payment_types,
        "published_locales": loc.published_locales,
        "policies": l.shop.policies.iter().map(policy).collect::<Vec<_>>(),
        "privacy_policy": of("privacy-policy"),
        "refund_policy": of("refund-policy"),
        "shipping_policy": of("shipping-policy"),
        "terms_of_service": of("terms-of-service"),
        "contact_information": of("contact-information"),
        "customer_accounts_enabled": true,
        "customer_accounts_optional": true,
        "types": [],
        "vendors": [],
        // Extra fields live on products and collections only; the shop's read blank, except
        // the Reviews app's Judge.me data.
        "metafields": { "judgeme": data.judgeme().map(|j| (*j).clone()).unwrap_or(Value::Null) },
        "metaobjects": metaobjects,
        "brand": { "logo": null, "colors": {}, "short_description": l.shop.description },
    });
    let cart = &l.cart;
    let items: Vec<Value> = cart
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
    let prefixed = if market.prefix.is_empty() { req.path.clone() } else if req.path == "/" { market.prefix.clone() } else { format!("{}{}", market.prefix, req.path) };
    let mut g = Map::new();
    g.insert("settings".into(), settings::liquid_settings(&p.theme, data));
    g.insert("shop".into(), shop);
    g.insert("routes".into(), loc.routes);
    g.insert(
        "request".into(),
        json!({
            "design_mode": false, "visual_preview_mode": false, "page_type": req.template, "path": req.path,
            "host": req.host, "origin": req.origin, "locale": loc.locale, "experiments": {},
        }),
    );
    g.insert("localization".into(), loc.localization);
    g.insert("template".into(), json!({ "name": req.template, "suffix": null, "directory": null }));
    g.insert("theme".into(), json!({ "id": req.theme.to_string(), "name": "Imported theme", "role": "main" }));
    g.insert(
        "collections".into(),
        Value::Array(l.cache.collection_list.iter().map(|c| drops::collection(c, data, None, false)).collect()),
    );
    g.insert("all_products".into(), json!("<lazy>"));
    let lazy = |hs: &[String], f: &dyn Fn(&str) -> Value| Value::Object(hs.iter().map(|x| (x.clone(), f(x))).collect());
    g.insert("linklists".into(), lazy(&h.menus, &|x| data.menu(x).map(|m| drops::linklist(&m, data)).unwrap_or(Value::Null)));
    g.insert("blogs".into(), lazy(&h.blogs, &|x| data.blog(x).map(|b| drops::blog(&b)).unwrap_or(Value::Null)));
    g.insert("pages".into(), lazy(&h.pages, &|x| data.page(x).map(|p| drops::page(&p)).unwrap_or(Value::Null)));
    g.insert("metaobjects".into(), g["shop"]["metaobjects"].clone());
    g.insert(
        "cart".into(),
        json!({
            "item_count": cart.item_count, "total_price": cart.total_price, "items_subtotal_price": cart.total_price,
            "original_total_price": cart.total_price, "total_discount": 0, "total_weight": 0,
            "currency": { "iso_code": l.currency, "symbol": currency_symbol(&l.currency) },
            "note": "", "attributes": {}, "cart_level_discount_applications": [], "discount_applications": [],
            "requires_shipping": cart.item_count > 0, "empty": cart.item_count == 0, "items": items,
        }),
    );
    g.insert("customer".into(), customer::drop(l.customer.as_ref()));
    g.insert("content_for_header".into(), json!(""));
    g.insert("content_for_index".into(), json!(""));
    g.insert("powered_by_link".into(), json!(""));
    g.insert("canonical_url".into(), json!(format!("{}{prefixed}", req.origin)));
    g.insert("page_title".into(), json!(l.shop.name));
    g.insert("page_description".into(), json!(l.shop.description));
    g.insert("handle".into(), json!(""));
    g.insert("current_page".into(), json!(1));
    g.insert("current_tags".into(), json!([]));
    let empty: Query = vec![];
    let search_query = (req.template == "search").then(|| req.listing.as_ref().unwrap_or(&empty));
    g.insert("search".into(), drops::search(search_query, data));
    g.insert("predictive_search".into(), json!({ "performed": false, "resources": {}, "terms": "" }));
    let recommendations = match &l.recommendations {
        Some((intent, list)) => json!({
            "performed": true,
            "intent": intent,
            "products": list.iter().map(|p| drops::product(p, data)).collect::<Vec<_>>(),
            "products_count": list.len(),
        }),
        None => json!({ "performed": false, "products": [], "products_count": 0 }),
    };
    g.insert("recommendations".into(), recommendations);
    g.insert("additional_checkout_buttons".into(), json!(false));
    g.insert("images".into(), json!({}));
    g.insert("scripts".into(), Value::Null);
    // `resourceGlobals`: the page's own product, collection, page, blog or article.
    if let Some((kind, handle, blog)) = resource_handle(&req.template, &req.path) {
        let mut put = |k: &str, v: Value, handle: &str, title: &str| {
            g.insert(k.into(), v);
            g.insert("handle".into(), json!(handle));
            g.insert("page_title".into(), json!(title));
        };
        match kind.as_str() {
            "product" => {
                if let Some(p) = data.product(&handle) {
                    put("product", drops::product(&p, data), &handle, &p.title);
                }
            }
            "collection" => {
                if let Some(c) = data.collection(&handle) {
                    let listed = req.listing.as_ref().map(|q| drops::Listed { query: q });
                    put("collection", drops::collection(&c, data, listed, true), &handle, &c.title);
                }
            }
            "page" => {
                if let Some(p) = data.page(&handle) {
                    put("page", drops::page(&p), &handle, &p.title);
                }
            }
            "blog" => {
                if let Some(b) = data.blog(&handle) {
                    put("blog", drops::blog(&b), &b.handle, &b.title);
                }
            }
            _ => {
                if let Some(b) = data.blog(blog.as_deref().unwrap_or("")) {
                    g.insert("blog".into(), drops::blog(&b));
                    if let Some(a) = b.articles.iter().find(|a| a.handle == handle) {
                        g.insert("article".into(), drops::article(a));
                        g.insert("handle".into(), json!(a.handle));
                        g.insert("page_title".into(), json!(a.title));
                    }
                }
            }
        }
    }
    Value::Object(g)
}

/// What stays the same for every page of a store, theme and market: what Next keeps in its
/// per-process caches (theme bundle, market pricing, the request's catalog) or reads once.
pub struct Prepared {
    theme: ThemeSettings,
    handles: Handles,
    store_money_format: Option<String>,
    pricing: Option<MarketPricing>,
    catalog: Option<Uuid>,
    /// Decrypts a stored customer phone (needs the store secret); see [`customer`].
    phone_decrypt: Option<std::sync::Arc<dyn Fn(&str) -> Option<String> + Send + Sync>>,
}

impl Prepared {
    /// Gives the decryptor for encrypted customer phones (`decryptCustomerPhone`).
    pub fn with_phone_decrypt(mut self, f: std::sync::Arc<dyn Fn(&str) -> Option<String> + Send + Sync>) -> Self {
        self.phone_decrypt = Some(f);
        self
    }
}

/// Loads [`Prepared`] for `req`'s store, theme and market.
pub async fn prepare(client: &ClientWrapper, req: &PageRequest) -> Result<Prepared, AnyErr> {
    let mut tx = Tx::begin(client, req.store, None).await?;
    let out = prepare_in(&mut tx, req).await;
    tx.end().await;
    out
}

async fn prepare_in(tx: &mut Tx<'_>, req: &PageRequest) -> Result<Prepared, AnyErr> {
    let market = req.market.as_ref().and_then(|m| Uuid::parse_str(&m.id).ok());
    let catalog = match market {
        Some(m) => catalog_for(tx, m).await?,
        None => None,
    };
    Ok(Prepared {
        theme: settings::load(tx, req.theme).await?,
        handles: handles(tx).await?,
        store_money_format: source::money_format(tx).await?,
        pricing: market_pricing_for(tx, market).await?,
        catalog,
        phone_decrypt: None,
    })
}

/// Builds a page's globals as parity JSON, in one read-only transaction on `client`.
pub async fn build(client: &ClientWrapper, req: &PageRequest, prep: &Prepared) -> Result<Value, AnyErr> {
    let tx = Tx::begin(client, req.store, prep.catalog).await?;
    let out = build_in(&tx, req, prep).await;
    tx.end().await;
    out
}

async fn build_in(tx: &Tx<'_>, req: &PageRequest, prep: &Prepared) -> Result<Value, AnyErr> {
    let pricing = prep.pricing.clone();
    let currency = pricing.as_ref().map(|p| p.currency.clone()).filter(|c| is_currency(c)).unwrap_or_else(|| "INR".into());
    let money_format = if currency == "INR" { prep.store_money_format.clone() } else { money_format_of(&currency) };
    let shop_currency = pricing.as_ref().map(|p| p.currency.clone()).unwrap_or_else(|| "INR".into());
    let decrypt = prep.phone_decrypt.as_deref().map(|f| f as customer::PhoneDecrypt);
    let (shop, cart, collections, customer, recommended) = tokio::try_join!(
        source::shop(tx, &req.host, &req.origin, &shop_currency),
        cart::cart(tx, req.cart, pricing.as_ref()),
        collection_list(tx),
        customer::load(tx, req.customer_token.as_deref(), pricing.as_ref(), decrypt),
        async {
            match &req.recommend {
                Some(r) => related::related_products(tx, r.product, r.limit, &r.intent, pricing.as_ref()).await.map(Some),
                None => Ok(None),
            }
        },
    )?;
    let recommendations = req.recommend.as_ref().zip(recommended).map(|(r, list)| {
        (r.intent.clone(), list.into_iter().map(std::sync::Arc::new).collect::<Vec<_>>())
    });
    let cache = DataCache::new(collections, pricing);
    let loaded = Loaded { cache, shop, cart, customer, recommendations, currency, money_format };
    for _ in 0..16 {
        let g = globals(req, &loaded, prep);
        if !loaded.cache.missing() {
            return Ok(g);
        }
        loaded.cache.fill(tx).await?;
    }
    Err("page data never finished loading".into())
}
