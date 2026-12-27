//! Products reads: `products.stats` (services/product-stats.service.ts).
use super::{db_err, R};
use crate::rpc::V;
use crate::Ctx;

/// core `LOW_STOCK_THRESHOLD`.
const LOW_STOCK_THRESHOLD: i32 = 5;

/// `productStats`: counts, stock tiles and the stock value at cost.
pub async fn stats(ctx: &Ctx<'_>) -> R<V> {
    let low: i32 = ctx
        .tx
        .query_opt(r#"select "low_stock_threshold" from "store" limit 1"#, &[])
        .await
        .map_err(db_err)?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .unwrap_or(LOW_STOCK_THRESHOLD);
    let c = ctx
        .tx
        .query_one(
            r#"select count(*), count(*) filter (where "product"."status" = 'active'),
                      count(*) filter (where "product"."status" = 'draft')
               from "product" where "product"."is_system_test" = false"#,
            &[],
        )
        .await
        .map_err(db_err)?;
    // sum(int * int) is numeric; TS reads it with Number(), so a float is exact enough here.
    let value: f64 = ctx
        .tx
        .query_one(
            r#"select (coalesce(sum(greatest(0, "inventory_level"."on_hand") * coalesce("variant"."cost_paise", "variant"."price_paise")), 0))::float8
               from "variant" inner join "product" on "product"."id" = "variant"."product_id"
               left join "inventory_level" on ("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."fulfils_online" = true)
               where ("variant"."archived_at" is null and "product"."is_system_test" = false)"#,
            &[],
        )
        .await
        .map_err(db_err)?
        .get(0);
    let t = ctx
        .tx
        .query_one(
            r#"select count(*) filter (where "units" = 0), count(*) filter (where "units" between 1 and $1::int)
               from (select coalesce(sum(greatest(0, "inventory_level"."on_hand" - "inventory_level"."reserved")), 0) as "units"
                     from "product"
                     left join "variant" on ("variant"."product_id" = "product"."id" and "variant"."archived_at" is null)
                     left join "inventory_level" on ("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."fulfils_online" = true)
                     where "product"."is_system_test" = false group by "product"."id") "per_product""#,
            &[&low],
        )
        .await
        .map_err(db_err)?;
    Ok(V::obj()
        .set("total", c.get::<_, i64>(0))
        .set("active", c.get::<_, i64>(1))
        .set("draft", c.get::<_, i64>(2))
        .set("lowStock", t.get::<_, i64>(1))
        .set("lowStockThreshold", low)
        .set("outOfStock", t.get::<_, i64>(0))
        .set("stockValuePaise", V::F(value))
        .build())
}

/// core `DEFAULT_GST_RATE_PERCENT`.
const DEFAULT_GST_RATE_PERCENT: i32 = 18;
/// `OPTION_FACETS_MAX` (services/product.service.ts).
const OPTION_FACETS_MAX: usize = 50;

/// `parseStoreTax(store.apps).composition`: true only when `store.apps` passes
/// `AppsSettingsSchema`, its `settings.core` is an object and `core.tax` (when given) passes
/// `StoreTaxSettingsSchema` with `composition: true`.
pub fn tax_composition(apps: Option<&serde_json::Value>) -> bool {
    use serde_json::Value;
    let Some(Value::Object(a)) = apps else { return false };
    match a.get("installed") {
        None => {}
        Some(Value::Array(xs)) if xs.iter().all(|x| x.as_str().map(|s| !s.is_empty()).unwrap_or(false)) => {}
        Some(_) => return false,
    }
    let settings = match a.get("settings") {
        None => return false,
        Some(Value::Object(s)) => s,
        Some(_) => return false,
    };
    let Some(Value::Object(core)) = settings.get("core") else { return false };
    let tax = match core.get("tax") {
        None | Some(Value::Null) => return false,
        Some(Value::Object(t)) => t,
        Some(_) => return false,
    };
    let flag = |k: &str| match tax.get(k) {
        None => Some(false),
        Some(Value::Bool(b)) => Some(*b),
        Some(_) => None,
    };
    match (flag("pricesIncludeGst"), flag("composition")) {
        (Some(_), Some(c)) => c,
        _ => false,
    }
}

/// `productFacets`: the Products list's filter values.
pub async fn facets(ctx: &Ctx<'_>) -> R<V> {
    let tx = ctx.tx;
    let distinct = |col: &'static str| async move {
        let rows = tx
            .query(&format!(r#"select distinct {col} from "product" where "product"."is_system_test" = $1"#), &[&false])
            .await
            .map_err(db_err)?;
        // `[...new Set(xs.filter(Boolean))].sort(localeCompare)`: first-seen order, then a stable sort.
        let mut xs: Vec<String> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for s in rows.iter().filter_map(|r| r.get::<_, Option<String>>(0)) {
            if !s.is_empty() && seen.insert(s.clone()) {
                xs.push(s);
            }
        }
        xs.sort_by(|a, b| crate::collate::locale_cmp(a, b));
        Ok::<_, crate::rpc::Out>(V::A(xs.into_iter().map(V::S).collect()))
    };
    let vendors = distinct(r#""vendor""#).await?;
    let types = distinct(r#""product_type""#).await?;
    let tags = distinct(r#"unnest("product"."tags")"#).await?;
    let opts = tx
        .query(
            r#"select distinct "product_option"."name", "product_option_value"."value", "product_option_value"."position"
               from "product_option_value" inner join "product_option" on "product_option"."id" = "product_option_value"."option_id"
               order by "product_option"."name" asc, "product_option_value"."position" asc"#,
            &[],
        )
        .await
        .map_err(db_err)?;
    // optionFacets: merged by trimmed lower-case name, first spelling kept, values deduped
    // case-insensitively, both capped at 50.
    let mut by_name: Vec<(String, String, Vec<String>)> = Vec::new();
    for r in &opts {
        let name: String = r.get(0);
        let value: String = r.get(1);
        let key = js_trim(&name).to_lowercase();
        if key.is_empty() {
            continue;
        }
        let idx = match by_name.iter().position(|(k, _, _)| *k == key) {
            Some(i) => i,
            None => {
                by_name.push((key, js_trim(&name).to_string(), Vec::new()));
                by_name.len() - 1
            }
        };
        let v = js_trim(&value).to_string();
        let entry = &mut by_name[idx].2;
        let seen = entry.iter().any(|x| x.to_lowercase() == v.to_lowercase());
        if !v.is_empty() && !seen && entry.len() < OPTION_FACETS_MAX {
            entry.push(v);
        }
    }
    let options: Vec<V> = by_name
        .into_iter()
        .take(OPTION_FACETS_MAX)
        .map(|(_, name, values)| V::obj().set("name", name).set("values", V::A(values.into_iter().map(V::S).collect())).build())
        .collect();
    let cols = tx
        .query(r#"select "id", "title" from "collection" order by "collection"."title" asc"#, &[])
        .await
        .map_err(db_err)?;
    let collections: Vec<V> = cols
        .iter()
        .map(|r| V::obj().set("id", super::cell(r, 0)).set("title", super::cell(r, 1)).build())
        .collect();
    let store = tx
        .query_opt(
            r#"select "gst_rate_percent", "apps", "low_stock_threshold" from "store" where "store"."id" = $1"#,
            &[&ctx.scope.member.store_id],
        )
        .await
        .map_err(db_err)?;
    let (rate, composition, low) = match &store {
        Some(r) => {
            let apps: Option<serde_json::Value> = r.get(1);
            (r.get::<_, i32>(0), tax_composition(apps.as_ref()), r.get::<_, i32>(2))
        }
        None => (DEFAULT_GST_RATE_PERCENT, false, LOW_STOCK_THRESHOLD),
    };
    Ok(V::obj()
        .set("vendors", vendors)
        .set("productTypes", types)
        .set("tags", tags)
        .set("options", V::A(options))
        .set("collections", V::A(collections))
        .set("gst", V::obj().set("ratePercent", rate).set("composition", composition).build())
        .set("lowStockThreshold", low)
        .build())
}

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

#[cfg(test)]
mod tests {
    use super::tax_composition;
    use serde_json::json;

    #[test]
    fn composition_like_parse_store_tax() {
        let on = json!({ "installed": ["emi"], "settings": { "core": { "tax": { "composition": true } } } });
        assert!(tax_composition(Some(&on)));
        assert!(tax_composition(Some(&json!({ "settings": { "core": { "tax": { "composition": true, "pricesIncludeGst": false } } } }))));
        assert!(!tax_composition(Some(&json!({ "installed": [""], "settings": { "core": { "tax": { "composition": true } } } }))));
        assert!(!tax_composition(Some(&json!({ "settings": { "core": { "tax": { "composition": true, "pricesIncludeGst": "yes" } } } }))));
        assert!(!tax_composition(Some(&json!({ "settings": { "core": [] } }))));
        assert!(!tax_composition(Some(&json!({ "settings": null }))));
        assert!(!tax_composition(None));
    }
}

// ---- products.get (getProduct, services/product-page.service.ts) ---------------------------

/// `product` columns in schema order (`tools/cols.ts product`).
pub(super) const PRODUCT_COLS: &[(&str, &str)] = &[
    ("id", "id"), ("storeId", "store_id"), ("handle", "handle"), ("title", "title"),
    ("templateSuffix", "template_suffix"), ("description", "description"), ("vendor", "vendor"),
    ("categoryId", "category_id"), ("productType", "product_type"), ("tags", "tags"),
    ("seoTitle", "seo_title"), ("seoDescription", "seo_description"), ("seoKeywords", "seo_keywords"),
    ("status", "status"), ("taxIncluded", "tax_included"), ("hsCode", "hs_code"),
    ("gstRatePercent", "gst_rate_percent"), ("featured", "featured"), ("isGiftCard", "is_gift_card"),
    ("trackSerials", "track_serials"), ("isSystemTest", "is_system_test"), ("saleStartsAt", "sale_starts_at"),
    ("saleEndsAt", "sale_ends_at"), ("preorderEnabled", "preorder_enabled"), ("preorderShipDate", "preorder_ship_date"),
    ("preorderShipsInDays", "preorder_ships_in_days"), ("preorderLimit", "preorder_limit"),
    ("preorderButtonLabel", "preorder_button_label"), ("preorderNote", "preorder_note"),
    ("preorderPaymentMode", "preorder_payment_mode"), ("preorderDepositPaise", "preorder_deposit_paise"),
    ("preorderDepositPercent", "preorder_deposit_percent"), ("preorderCampaignId", "preorder_campaign_id"),
    ("preorderOwn", "preorder_own"), ("preorderHideFromCollectionsUntilLaunch", "preorder_hide_until_launch"),
    ("launchAt", "launch_at"), ("createdAt", "created_at"), ("updatedAt", "updated_at"),
];

/// The variant columns getProduct selects, in its order (`preorderOverride` is read, not sent).
const VARIANT_COLS: &[(&str, &str)] = &[
    ("id", r#""variant"."id""#), ("title", r#""variant"."title""#), ("sku", r#""variant"."sku""#),
    ("barcode", r#""variant"."barcode""#), ("pricePaise", r#""variant"."price_paise""#),
    ("mrpPaise", r#""variant"."mrp_paise""#), ("costPaise", r#""variant"."cost_paise""#),
    ("taxable", r#""variant"."taxable""#), ("trackInventory", r#""variant"."track_inventory""#),
    ("hiddenOnStore", r#""variant"."hidden_on_store""#), ("preorderOverride", r#""variant"."preorder_override""#),
    ("requiresShipping", r#""variant"."requires_shipping""#), ("weightGrams", r#""variant"."weight_grams""#),
    ("weightUnit", r#""variant"."weight_unit""#), ("hsCode", r#""variant"."hs_code""#),
    ("countryOfOrigin", r#""variant"."country_of_origin""#), ("gstRatePercent", r#""variant"."gst_rate_percent""#),
    ("boxPresetId", r#""variant"."box_preset_id""#), ("packageLengthCm", r#""variant"."package_length_cm""#),
    ("packageWidthCm", r#""variant"."package_width_cm""#), ("packageHeightCm", r#""variant"."package_height_cm""#),
    ("boxOwn", r#""variant"."box_own""#), ("mediaId", r#""variant"."media_id""#),
    ("onHand", r#""sellable_stock"."on_hand""#), ("reserved", r#""sellable_stock"."reserved""#),
];

/// core `itemLabel`: the product title alone for a "Default Title" variant.
pub(super) fn item_label(product_title: &str, variant_title: &str) -> String {
    let t = js_trim(variant_title).to_ascii_lowercase();
    if t.is_empty() || t == "default" || t == "default title" {
        product_title.to_string()
    } else {
        format!("{product_title} / {variant_title}")
    }
}

pub async fn get(ctx: &Ctx<'_>, i: super::In) -> R<V> {
    use super::cell;
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| super::bad_input("id"))?;
    let tx = ctx.tx;
    let pcols: Vec<String> = PRODUCT_COLS.iter().map(|(_, c)| format!(r#""{c}""#)).collect();
    let Some(p) = tx
        .query_opt(&format!(r#"select {} from "product" where "product"."id" = $1"#, pcols.join(", ")), &[&id])
        .await
        .map_err(db_err)?
    else {
        return Ok(V::Null);
    };
    let vcols: Vec<&str> = VARIANT_COLS.iter().map(|(_, c)| *c).collect();
    let variants = tx
        .query(
            &format!(
                r#"select {} from "variant" left join (select "variant_id", sum("on_hand")::int as "on_hand", sum("reserved")::int as "reserved" from "inventory_level" where "inventory_level"."fulfils_online" = true group by "inventory_level"."variant_id") "sellable_stock" on "sellable_stock"."variant_id" = "variant"."id"
                   where ("variant"."product_id" = $1 and "variant"."archived_at" is null) order by "variant"."position" asc"#,
                vcols.join(", ")
            ),
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let options = tx
        .query(
            r#"select "id", "name" from "product_option" where "product_option"."product_id" = $1 order by "product_option"."position" asc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let values = tx
        .query(
            r#"select "product_option_value"."id", "product_option_value"."option_id", "product_option_value"."value"
               from "product_option_value" inner join "product_option" on "product_option"."id" = "product_option_value"."option_id"
               where "product_option"."product_id" = $1 order by "product_option_value"."position" asc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let links = tx
        .query(
            r#"select "variant_option_value"."variant_id", "variant_option_value"."option_value_id"
               from "variant_option_value" inner join "variant" on "variant"."id" = "variant_option_value"."variant_id"
               where "variant"."product_id" = $1"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let images = tx
        .query(
            r#"select "media"."id", "media"."url", "media"."alt", "media"."content_type" from "product_media"
               inner join "media" on "media"."id" = "product_media"."media_id"
               where "product_media"."product_id" = $1 order by "product_media"."position" asc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let vmedia = tx
        .query(
            r#"select "variant_media"."variant_id", "variant_media"."media_id" from "variant_media"
               inner join "variant" on "variant"."id" = "variant_media"."variant_id"
               where "variant"."product_id" = $1 order by "variant_media"."variant_id" asc, "variant_media"."position" asc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let components = tx
        .query(
            r#"select "variant_component"."variant_id", "variant_component"."component_variant_id", "variant_component"."quantity",
                      "part_variant"."product_id", "part_product"."title", "part_variant"."title"
               from "variant_component" inner join "variant" "bundle_variant" on "bundle_variant"."id" = "variant_component"."variant_id"
               left join "variant" "part_variant" on "part_variant"."id" = "variant_component"."component_variant_id"
               left join "product" "part_product" on "part_product"."id" = "part_variant"."product_id"
               where "bundle_variant"."product_id" = $1 order by "variant_component"."id" asc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let used_in = tx
        .query(
            r#"select "variant_component"."component_variant_id", "bundle_variant"."id", "variant_component"."quantity",
                      "bundle_variant"."product_id", "bundle_product"."title", "bundle_variant"."title"
               from "variant_component" inner join "variant" "part_variant" on "part_variant"."id" = "variant_component"."component_variant_id"
               inner join "variant" "bundle_variant" on "bundle_variant"."id" = "variant_component"."variant_id"
               inner join "product" "bundle_product" on "bundle_product"."id" = "bundle_variant"."product_id"
               where ("part_variant"."product_id" = $1 and "bundle_variant"."archived_at" is null)
               order by "bundle_product"."title" asc, "bundle_variant"."title" asc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;

    let label = |r: &tokio_postgres::Row| -> String {
        match r.get::<_, Option<String>>(4) {
            None => String::new(),
            Some(pt) => item_label(&pt, &r.get::<_, Option<String>>(5).unwrap_or_default()),
        }
    };
    let made = |r: &tokio_postgres::Row| {
        V::obj()
            .set("variantId", cell(r, 1))
            .set("quantity", cell(r, 2))
            .set("productId", cell(r, 3))
            .set("label", label(r))
            .build()
    };
    // valuesOfVariant: per variant, its values in link order.
    let mut fields: Vec<(String, V)> = PRODUCT_COLS.iter().enumerate().map(|(i, (k, _))| (k.to_string(), cell(&p, i))).collect();
    fields.push((
        "images".into(),
        V::A(images
            .iter()
            .map(|r| V::obj().set("id", cell(r, 0)).set("url", cell(r, 1)).set("alt", cell(r, 2)).set("contentType", cell(r, 3)).build())
            .collect()),
    ));
    let opt_ids: Vec<uuid::Uuid> = options.iter().map(|o| o.get(0)).collect();
    fields.push((
        "options".into(),
        V::A(options
            .iter()
            .map(|o| {
                let oid: uuid::Uuid = o.get(0);
                let vals: Vec<V> = values
                    .iter()
                    .filter(|v| v.get::<_, uuid::Uuid>(1) == oid)
                    .map(|v| V::obj().set("id", cell(v, 0)).set("value", cell(v, 2)).build())
                    .collect();
                V::obj().set("id", cell(o, 0)).set("name", cell(o, 1)).set("values", V::A(vals)).build()
            })
            .collect()),
    ));
    let mut out_variants = Vec::with_capacity(variants.len());
    for v in &variants {
        let vid: uuid::Uuid = v.get(0);
        let mut vf: Vec<(String, V)> = Vec::new();
        let mut over: Option<serde_json::Value> = None;
        for (i, (k, _)) in VARIANT_COLS.iter().enumerate() {
            if *k == "preorderOverride" {
                over = v.get(i);
            } else {
                vf.push((k.to_string(), cell(v, i)));
            }
        }
        let (allowed, limit) = match &over {
            Some(serde_json::Value::Object(o)) => (
                o.get("enabled") != Some(&serde_json::Value::Bool(false)),
                match o.get("limit") {
                    None | Some(serde_json::Value::Null) => V::Null,
                    Some(x) => V::J(x.clone()),
                },
            ),
            _ => (true, V::Null),
        };
        vf.push(("preorderAllowed".into(), V::Bool(allowed)));
        vf.push(("preorderLimit".into(), limit));
        let own: Vec<V> = vmedia
            .iter()
            .filter(|r| r.get::<_, uuid::Uuid>(0) == vid)
            .map(|r| cell(r, 1))
            .collect();
        let media_ids = if !own.is_empty() {
            own
        } else {
            match v.get::<_, Option<uuid::Uuid>>(22) {
                Some(m) => vec![V::S(m.to_string())],
                None => vec![],
            }
        };
        vf.push(("mediaIds".into(), V::A(media_ids)));
        vf.push((
            "components".into(),
            V::A(components.iter().filter(|r| r.get::<_, uuid::Uuid>(0) == vid).map(made).collect()),
        ));
        vf.push((
            "usedIn".into(),
            V::A(used_in.iter().filter(|r| r.get::<_, Option<uuid::Uuid>>(0) == Some(vid)).map(made).collect()),
        ));
        // optionValues: per option, the first linked value of that option, else ''.
        let mine: Vec<&tokio_postgres::Row> = links
            .iter()
            .filter(|l| l.get::<_, uuid::Uuid>(0) == vid)
            .filter_map(|l| {
                let ov: uuid::Uuid = l.get(1);
                values.iter().find(|x| x.get::<_, uuid::Uuid>(0) == ov)
            })
            .collect();
        let ovs: Vec<V> = opt_ids
            .iter()
            .map(|oid| {
                mine.iter()
                    .find(|x| x.get::<_, uuid::Uuid>(1) == *oid)
                    .map(|x| V::S(x.get::<_, String>(2)))
                    .unwrap_or(V::S(String::new()))
            })
            .collect();
        vf.push(("optionValues".into(), V::A(ovs)));
        out_variants.push(V::O(vf));
    }
    fields.push(("variants".into(), V::A(out_variants)));
    Ok(V::O(fields))
}

/// `aiProvider() !== null` from the AI env (`loadAiEnv`); `None` when a value is malformed
/// (TS throws there, and the product page's catch turns that into "no AI button").
fn ai_configured() -> Option<bool> {
    let get = |k: &str| std::env::var(k).ok().filter(|v| !v.trim().is_empty());
    let provider = get("AI_PROVIDER");
    if let Some(p) = &provider {
        if !["gateway", "openrouter", "mock", "off"].contains(&p.as_str()) {
            return None;
        }
    }
    for k in ["AI_MODEL", "AI_MODEL_STRONG"] {
        if get(k).map(|v| v.chars().count() < 3).unwrap_or(false) {
            return None;
        }
    }
    if let Some(v) = get("AI_MAX_STEPS") {
        match v.trim().parse::<f64>() {
            Ok(n) if n.fract() == 0.0 && (1.0..=20.0).contains(&n) => {}
            _ => return None,
        }
    }
    let gateway = get("AI_GATEWAY_API_KEY").is_some();
    let openrouter = get("OPENROUTER_API_KEY").is_some();
    Some(match provider.as_deref() {
        Some("off") => false,
        Some("mock") => get("NODE_ENV").as_deref() != Some("production"),
        Some("gateway") => gateway,
        Some("openrouter") => openrouter,
        _ => gateway || openrouter,
    })
}

/// `aiStatus(...).productWriter`: AI on, the store's "productWriter" toggle not false, and the
/// member may write products. Any failure: false.
async fn ai_writer(ctx: &Ctx<'_>) -> bool {
    if ai_configured() != Some(true) {
        return false;
    }
    let row = ctx
        .tx
        .query_opt(r#"select "features" from "ai_settings" where "ai_settings"."store_id" = $1"#, &[&ctx.scope.member.store_id])
        .await;
    let features: Option<serde_json::Value> = match row {
        Err(_) => return false,
        Ok(None) => None,
        Ok(Some(r)) => r.get(0),
    };
    let on = match features {
        Some(serde_json::Value::Object(m)) => m.get("productWriter") != Some(&serde_json::Value::Bool(false)),
        _ => true,
    };
    on && ctx.scope.can("products.write")
}

/// `products.getPage` (`productPage`): `get` (null without an id), `facets`, the shipping boxes
/// for a member who may read settings, and whether "Write with AI" shows.
pub async fn get_page(ctx: &Ctx<'_>, i: super::In) -> R<V> {
    i.object(false)?;
    let id = i.opt_uuid("id")?;
    let product = match id {
        Some(id) => get(ctx, super::In::new(serde_json::json!({ "id": id }))).await?,
        None => V::Null,
    };
    let facets = facets(ctx).await?;
    let boxes = if ctx.scope.can("settings.read") {
        let raw: Option<serde_json::Value> = ctx
            .tx
            .query_opt(r#"select "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
            .await
            .map_err(db_err)?
            .and_then(|r| r.get(0));
        let parsed = super::shipping_settings::parse_shipping_settings(raw.as_ref());
        V::J(parsed.get("boxPresets").map(|b| b.to_value()).unwrap_or(serde_json::Value::Array(vec![])))
    } else {
        V::A(vec![])
    };
    let ai = ai_writer(ctx).await;
    Ok(V::obj().set("product", product).set("facets", facets).set("boxPresets", boxes).set("aiWriter", ai).build())
}
