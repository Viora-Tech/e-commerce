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
