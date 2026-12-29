//! Writes, group K (round 9): `products.delete` (delete, or archive what history points at) and
//! `products.bulkEdit` (the bulk sheet: every row checked first, then all of it written).
//! Nothing is sent to anyone. What hands back: bundles in a stock cell, upper-case ids and
//! non-ASCII SKUs (TS compares strings / JS case folding), a handle TS's path rules would treat
//! differently, a stock cell without inventory access or one that needs approval, a stock cell on
//! a bundle's component. Round 10 adds inbound shipment attach/detach/delete/outstanding, sold
//! lines, customer delete and the customer privacy settings.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::{inventory_error, outbox};
use super::kit_writes_d::{fill_missing_sale_cost, uid_at};
use super::kit_writes_f::not_found;
use super::mo_values::js_trim;
use super::writes::{record_change, record_change_noted, Note, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use tokio_postgres::types::ToSql;
use uuid::Uuid;

type Param = Box<dyn ToSql + Sync + Send>;

fn params(v: &[Param]) -> Vec<&(dyn ToSql + Sync)> {
    v.iter().map(|b| b.as_ref() as &(dyn ToSql + Sync)).collect()
}

fn has_upper(s: &str) -> bool {
    s.chars().any(|c| c.is_ascii_uppercase())
}

/// `noteProductsChanged` (500 ids an event) for these product ids.
async fn note_changed(ctx: &Ctx<'_>, ids: &[String]) -> R<()> {
    let mut uniq: Vec<String> = Vec::new();
    for id in ids {
        if !uniq.contains(id) {
            uniq.push(id.clone());
        }
    }
    for chunk in uniq.chunks(500) {
        outbox(ctx, "catalog.products_changed", json!({ "productIds": chunk })).await?;
    }
    Ok(())
}

// ---- products.delete --------------------------------------------------------------------------

/// `encodeURIComponent` for a handle that needs no escaping; anything else hands back.
fn plain_uri(handle: &str) -> R<String> {
    if handle.chars().all(|c| c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c)) {
        Ok(handle.to_string())
    } else {
        Err(back("product handle encodeURIComponent would change (TS answers)"))
    }
}

/// `products.delete` (`deleteProduct`): deleted when no order, cart, stock document or review
/// points at it; else archived with its variants. Answers `{ outcome }`.
pub async fn products_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_delete"), &i)?;
    let id = uid_at(&input, "id")?;
    let pid = id.to_string();
    if query_opt_c(ctx, r#"select "id" from "product" where "product"."id" = $1"#, &[&id]).await?.is_none() {
        return Err(not_found("Product not found"));
    }
    let ids: Vec<Uuid> = query_c(ctx, r#"select "id" from "variant" where "variant"."product_id" = $1"#, &[&id]).await?.iter().map(|r| r.get(0)).collect();
    let held = if ids.is_empty() {
        false
    } else {
        query_opt_c(
            ctx,
            r#"select 1 where exists (select 1 from "order_line" where "order_line"."variant_id" = any($1))
                or exists (select 1 from "cart_line" where "cart_line"."variant_id" = any($1))
                or exists (select 1 from "purchase_order_line" where "purchase_order_line"."variant_id" = any($1))
                or exists (select 1 from "transfer_line" where "transfer_line"."variant_id" = any($1))"#,
            &[&ids],
        )
        .await?
        .is_some()
    };
    let reviewed = query_opt_c(ctx, r#"select 1 from "review" where "review"."product_id" = $1 limit 1"#, &[&id]).await?.is_some();
    let outcome = if held || reviewed {
        exec_c(ctx, r#"update "product" set "status" = 'archived', "updated_at" = $1 where "product"."id" = $2"#, &[&now(), &id]).await?;
        exec_c(ctx, r#"update "variant" set "archived_at" = $1 where "variant"."product_id" = $2"#, &[&now(), &id]).await?;
        note_changed(ctx, &[pid.clone()]).await?;
        "archived"
    } else {
        exec_c(ctx, r#"delete from "collection_product" where "collection_product"."product_id" = $1"#, &[&id]).await?;
        exec_c(ctx, r#"delete from "back_in_stock_signup" where "back_in_stock_signup"."product_id" = $1"#, &[&id]).await?;
        if !ids.is_empty() {
            exec_c(ctx, r#"delete from "variant_option_value" where "variant_option_value"."variant_id" = any($1)"#, &[&ids]).await?;
            exec_c(ctx, r#"delete from "inventory_adjustment" where "inventory_adjustment"."variant_id" = any($1)"#, &[&ids]).await?;
            exec_c(ctx, r#"delete from "inventory_level" where "inventory_level"."variant_id" = any($1)"#, &[&ids]).await?;
            exec_c(ctx, r#"delete from "variant" where "variant"."id" = any($1)"#, &[&ids]).await?;
        }
        let options: Vec<Uuid> = query_c(ctx, r#"select "id" from "product_option" where "product_option"."product_id" = $1"#, &[&id]).await?.iter().map(|r| r.get(0)).collect();
        if !options.is_empty() {
            exec_c(ctx, r#"delete from "product_option_value" where "product_option_value"."option_id" = any($1)"#, &[&options]).await?;
            exec_c(ctx, r#"delete from "product_option" where "product_option"."product_id" = $1"#, &[&id]).await?;
        }
        exec_c(ctx, r#"delete from "product_media" where "product_media"."product_id" = $1"#, &[&id]).await?;
        let gone = query_opt_c(ctx, r#"delete from "product" where "product"."id" = $1 returning "handle", "status", "is_system_test""#, &[&id]).await?;
        note_changed(ctx, &[pid.clone()]).await?;
        if let Some(g) = gone {
            let live = g.get::<_, String>(1) != "draft" && !g.get::<_, bool>(2);
            if live {
                let path = format!("/products/{}", plain_uri(&g.get::<_, String>(0))?);
                outbox(ctx, "seo.paths_removed", json!({ "paths": [path] })).await?;
            }
        }
        "deleted"
    };
    let out = V::obj().set("outcome", outcome).build();
    record_change(ctx, "products.delete", &i, &out).await;
    Ok(out)
}

// ---- products.bulkEdit ------------------------------------------------------------------------

const PRODUCT_KEYS: [&str; 11] = ["title", "status", "vendor", "productType", "tags", "handle", "seoTitle", "seoDescription", "featured", "taxIncluded", "templateSuffix"];
const VARIANT_KEYS: [&str; 14] = [
    "pricePaise", "mrpPaise", "costPaise", "sku", "barcode", "weightGrams", "hsCode", "gstRatePercent", "trackInventory", "countryOfOrigin", "packageLengthCm", "packageWidthCm", "packageHeightCm", "boxPresetId",
];
const PACKAGE_KEYS: [&str; 3] = ["packageLengthCm", "packageWidthCm", "packageHeightCm"];
const PUBLISHED_EVENT_MAX: usize = 20;

fn product_col(k: &str) -> &'static str {
    match k {
        "title" => "title",
        "status" => "status",
        "vendor" => "vendor",
        "productType" => "product_type",
        "tags" => "tags",
        "handle" => "handle",
        "seoTitle" => "seo_title",
        "seoDescription" => "seo_description",
        "featured" => "featured",
        "taxIncluded" => "tax_included",
        _ => "template_suffix",
    }
}

fn variant_col(k: &str) -> &'static str {
    match k {
        "pricePaise" => "price_paise",
        "mrpPaise" => "mrp_paise",
        "costPaise" => "cost_paise",
        "sku" => "sku",
        "barcode" => "barcode",
        "weightGrams" => "weight_grams",
        "hsCode" => "hs_code",
        "gstRatePercent" => "gst_rate_percent",
        "trackInventory" => "track_inventory",
        "countryOfOrigin" => "country_of_origin",
        "packageLengthCm" => "package_length_cm",
        "packageWidthCm" => "package_width_cm",
        "packageHeightCm" => "package_height_cm",
        _ => "box_preset_id",
    }
}

/// A cell value bound with the column's type.
fn cell_param(k: &str, v: &Value) -> R<Param> {
    Ok(match k {
        "tags" => Box::new(v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect::<Vec<String>>()).unwrap_or_default()),
        "featured" | "taxIncluded" | "trackInventory" => Box::new(v.as_bool().ok_or_else(|| back("bool cell"))?),
        "pricePaise" | "mrpPaise" | "costPaise" | "weightGrams" | "gstRatePercent" | "packageLengthCm" | "packageWidthCm" | "packageHeightCm" => {
            Box::new(v.as_i64().map(|n| i32::try_from(n).map_err(|_| back("int cell"))).transpose()?)
        }
        _ => Box::new(v.as_str().map(str::to_string)),
    })
}

/// `blankToNull`: an emptied text cell means no value.
fn blank_to_null(v: &Value) -> Value {
    match v.as_str() {
        Some(s) if !s.trim().is_empty() => Value::String(s.trim().to_string()),
        _ => Value::Null,
    }
}

fn normalise_product(p: &Map<String, Value>) -> Map<String, Value> {
    let mut out = p.clone();
    for k in ["vendor", "productType", "seoTitle", "seoDescription", "templateSuffix"] {
        if let Some(v) = p.get(k) {
            out.insert(k.into(), blank_to_null(v));
        }
    }
    if let Some(Value::Array(ids)) = p.get("collectionIds") {
        let mut s: Vec<String> = Vec::new();
        for x in ids.iter().filter_map(Value::as_str) {
            if !s.iter().any(|y| y == x) {
                s.push(x.to_string());
            }
        }
        s.sort();
        out.insert("collectionIds".into(), json!(s));
    }
    if let Some(Value::Array(tags)) = p.get("tags") {
        let mut s: Vec<String> = Vec::new();
        for t in tags.iter().filter_map(Value::as_str).map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) {
            if !s.contains(&t) {
                s.push(t);
            }
        }
        out.insert("tags".into(), json!(s));
    }
    out
}

fn normalise_variant(v: &Map<String, Value>) -> Map<String, Value> {
    let mut out = v.clone();
    for k in ["sku", "barcode", "hsCode"] {
        if let Some(x) = v.get(k) {
            out.insert(k.into(), blank_to_null(x));
        }
    }
    if let Some(x) = v.get("countryOfOrigin") {
        out.insert("countryOfOrigin".into(), match blank_to_null(x) {
            Value::String(s) => Value::String(s.to_ascii_uppercase()),
            _ => Value::Null,
        });
    }
    out
}

/// `patch[k] ?? null` against `current[k] ?? null` (JSON.stringify equality).
fn differs(patch: &Map<String, Value>, current: &Map<String, Value>, k: &str) -> bool {
    patch.get(k).unwrap_or(&Value::Null) != current.get(k).unwrap_or(&Value::Null)
}

fn opt_i(v: Option<&Value>) -> Option<i64> {
    v.and_then(Value::as_i64)
}

struct Row {
    id: String,
    product: Option<Map<String, Value>>,
    variant: Option<Map<String, Value>>,
    stock: Vec<(String, i64)>,
}

struct Errs(Vec<Value>);
impl Errs {
    fn fail(&mut self, variant: &str, field: &str, message: impl Into<String>) {
        self.0.push(json!({ "variantId": variant, "field": field, "message": message.into() }));
    }
}

/// `settleBoxOwn` for one product's live variants (in order): which edited ones now have their
/// own box (true) or follow the product again (false). Only changes.
fn settle_box_own(rows: &[(Uuid, bool, [Value; 4], bool)]) -> Vec<(Uuid, bool)> {
    let reference = rows.iter().find(|r| !r.1 && !r.3).map(|r| r.2.clone());
    let product_box = match reference {
        Some(b) => Some(b),
        None => {
            let mut counts: Vec<([Value; 4], usize)> = Vec::new();
            for r in rows.iter().filter(|r| r.3) {
                match counts.iter_mut().find(|c| c.0 == r.2) {
                    Some(c) => c.1 += 1,
                    None => counts.push((r.2.clone(), 1)),
                }
            }
            let mut best: Option<([Value; 4], usize)> = None;
            for c in counts {
                if best.as_ref().map_or(true, |b| c.1 > b.1) {
                    best = Some(c);
                }
            }
            best.map(|b| b.0)
        }
    };
    let Some(pb) = product_box else { return vec![] };
    rows.iter().filter(|r| r.3).filter_map(|r| {
        let own = r.2 != pb;
        (own != r.1).then_some((r.0, own))
    }).collect()
}

/// `settleEditedBoxes`.
async fn settle_edited_boxes(ctx: &Ctx<'_>, edited: &[Uuid]) -> R<()> {
    if edited.is_empty() {
        return Ok(());
    }
    let products: Vec<Uuid> = query_c(ctx, r#"select distinct "product_id" from "variant" where "variant"."id" = any($1)"#, &[&edited]).await?.iter().map(|r| r.get(0)).collect();
    let rows = query_c(
        ctx,
        r#"select "id", "product_id", coalesce("box_own", false), to_jsonb("box_preset_id"), to_jsonb("package_length_cm"), to_jsonb("package_width_cm"), to_jsonb("package_height_cm") from "variant" where ("variant"."product_id" = any($1) and "variant"."archived_at" is null) order by "variant"."position" asc, "variant"."id" asc"#,
        &[&products],
    )
    .await?;
    for p in &products {
        let list: Vec<(Uuid, bool, [Value; 4], bool)> = rows
            .iter()
            .filter(|r| r.get::<_, Uuid>(1) == *p)
            .map(|r| {
                let id: Uuid = r.get(0);
                let b = |n: usize| r.get::<_, Option<Value>>(n).unwrap_or(Value::Null);
                (id, r.get::<_, bool>(2), [b(3), b(4), b(5), b(6)], edited.contains(&id))
            })
            .collect();
        for (id, own) in settle_box_own(&list) {
            exec_c(ctx, r#"update "variant" set "box_own" = $1 where "variant"."id" = $2"#, &[&own, &id]).await?;
        }
    }
    Ok(())
}

/// `products.bulkEdit` (`bulkEdit` + the automatic collections re-sync when it saved).
pub async fn products_bulk_edit(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_bulk_edit"), &i)?;
    let raw_rows = input["rows"].as_array().cloned().unwrap_or_default();
    // `can(PRODUCTS_WRITE, rows with a stock cell → INVENTORY_WRITE)`.
    if raw_rows.iter().any(|r| r.get("stock").is_some_and(|s| !s.is_null())) {
        if !ctx.scope.can("inventory.write") || ctx.scope.must_ask("inventory.write") {
            return Err(back("stock cells: inventory access or its approval (TS answers)"));
        }
    }
    super::heavy::heavy(ctx, "bulk").await?;
    let reason = s_at(&input, "stockReason").unwrap_or("correction").to_string();
    let mut rows: Vec<Row> = Vec::new();
    for r in &raw_rows {
        let id = s_at(r, "variantId").unwrap_or_default().to_string();
        let stock: Vec<(String, i64)> = r.get("stock").and_then(Value::as_object).map(|o| o.iter().map(|(k, v)| (k.clone(), v.as_i64().unwrap_or(0))).collect()).unwrap_or_default();
        let product = r.get("product").and_then(Value::as_object).map(normalise_product);
        let variant = r.get("variant").and_then(Value::as_object).map(normalise_variant);
        let ids_upper = has_upper(&id)
            || stock.iter().any(|(k, _)| has_upper(k))
            || product.as_ref().and_then(|p| p.get("collectionIds")).and_then(Value::as_array).is_some_and(|a| a.iter().filter_map(Value::as_str).any(has_upper));
        if ids_upper {
            return Err(back("upper-case ids (TS compares the strings)"));
        }
        if variant.as_ref().and_then(|v| v.get("sku")).and_then(Value::as_str).is_some_and(|s| !s.is_ascii()) {
            return Err(back("non-ASCII SKU (JS toLowerCase)"));
        }
        rows.push(Row { id, product, variant, stock });
    }
    let mut errs = Errs(Vec::new());
    let mut ids: Vec<String> = Vec::new();
    for r in &rows {
        if !ids.contains(&r.id) {
            ids.push(r.id.clone());
        }
    }
    if ids.len() != rows.len() {
        let mut seen: Vec<&str> = Vec::new();
        for r in &rows {
            if seen.contains(&r.id.as_str()) {
                errs.fail(&r.id, "row", "This variant is in the sheet twice");
            }
            seen.push(&r.id);
        }
    }
    let id_uuids: Vec<Uuid> = ids.iter().map(|s| Uuid::parse_str(s).map_err(|_| back("variant id"))).collect::<R<_>>()?;
    let found = query_c(
        ctx,
        r#"select v."id"::text, json_build_object(
              'productId', v."product_id", 'pricePaise', v."price_paise", 'mrpPaise', v."mrp_paise", 'costPaise', v."cost_paise", 'sku', v."sku", 'barcode', v."barcode",
              'weightGrams', v."weight_grams", 'hsCode', v."hs_code", 'gstRatePercent', v."gst_rate_percent", 'trackInventory', v."track_inventory",
              'countryOfOrigin', v."country_of_origin", 'packageLengthCm', v."package_length_cm", 'packageWidthCm', v."package_width_cm", 'packageHeightCm', v."package_height_cm",
              'boxPresetId', v."box_preset_id", 'handle', p."handle", 'seoTitle', p."seo_title", 'seoDescription', p."seo_description", 'featured', p."featured",
              'taxIncluded', p."tax_included", 'templateSuffix', p."template_suffix", 'title', p."title", 'status', p."status", 'vendor', p."vendor",
              'productType', p."product_type", 'tags', p."tags")::jsonb
           from "variant" v inner join "product" p on p."id" = v."product_id" where (v."id" = any($1) and v."archived_at" is null)"#,
        &[&id_uuids],
    )
    .await?;
    let current: Vec<(String, Map<String, Value>)> = found
        .iter()
        .map(|r| (r.get::<_, String>(0), r.get::<_, Value>(1).as_object().cloned().unwrap_or_default()))
        .collect();
    let cur_of = |id: &str| current.iter().find(|c| c.0 == id).map(|c| &c.1);
    let pid_of = |c: &Map<String, Value>| c.get("productId").and_then(Value::as_str).unwrap_or("").to_string();

    // Product cells repeat on every row of a product; they must agree.
    let mut product_patch: Vec<(String, Map<String, Value>, String)> = Vec::new();
    let agree: Vec<&str> = PRODUCT_KEYS.iter().copied().chain(["collectionIds"]).collect();
    for r in &rows {
        let Some(cur) = cur_of(&r.id) else {
            errs.fail(&r.id, "row", "Variant not found");
            continue;
        };
        let Some(p) = &r.product else { continue };
        let pid = pid_of(cur);
        match product_patch.iter_mut().find(|x| x.0 == pid) {
            None => product_patch.push((pid, p.clone(), r.id.clone())),
            Some(seen) => {
                for key in &agree {
                    match (p.get(*key), seen.1.get(*key)) {
                        (Some(a), Some(b)) if a != b => errs.fail(&r.id, key, "Differs from another row of the same product"),
                        (Some(a), None) => {
                            seen.1.insert((*key).into(), a.clone());
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    // Rules over two cells, and the SKUs.
    let hs = regex::Regex::new(r"^\d{4,8}$").expect("hs regex");
    let mut sku_groups: Vec<(String, Vec<String>)> = Vec::new();
    let mut patched_sku: Vec<(String, String)> = Vec::new();
    for r in rows.iter_mut() {
        let Some(cur) = cur_of(&r.id) else { continue };
        let vp = r.variant.as_ref();
        let price = vp.and_then(|v| opt_i(v.get("pricePaise"))).or_else(|| opt_i(cur.get("pricePaise")));
        let mrp = match vp.filter(|v| v.contains_key("mrpPaise")) {
            Some(v) => opt_i(v.get("mrpPaise")),
            None => opt_i(cur.get("mrpPaise")),
        };
        if let (Some(m), Some(p)) = (mrp, price) {
            if m < p {
                errs.fail(&r.id, "mrpPaise", "Compare-at price must not be below the price");
            }
        }
        if let Some(h) = vp.and_then(|v| v.get("hsCode")).and_then(Value::as_str) {
            if !h.is_empty() && !hs.is_match(h) {
                errs.fail(&r.id, "hsCode", "HSN must be 4 to 8 digits");
            }
        }
        let dims: Vec<Value> = PACKAGE_KEYS
            .iter()
            .map(|k| match vp.filter(|v| v.contains_key(*k)) {
                Some(v) => v.get(*k).cloned().unwrap_or(Value::Null),
                None => cur.get(*k).cloned().unwrap_or(Value::Null),
            })
            .collect();
        if let Some(v) = r.variant.as_mut() {
            if PACKAGE_KEYS.iter().any(|k| v.contains_key(*k)) {
                if dims.iter().any(Value::is_null) && dims.iter().any(|d| !d.is_null()) {
                    errs.fail(&r.id, "packageLengthCm", "Set length, width and height together");
                } else if dims.iter().all(|d| !d.is_null()) && !v.contains_key("boxPresetId") {
                    v.insert("boxPresetId".into(), Value::Null);
                }
            }
        }
        let patched = r.variant.as_ref().is_some_and(|v| v.contains_key("sku"));
        let sku = if patched { r.variant.as_ref().and_then(|v| v.get("sku")).and_then(Value::as_str).map(str::to_string) } else { cur.get("sku").and_then(Value::as_str).map(str::to_string) };
        if let Some(s) = sku.filter(|s| !s.is_empty()) {
            if !s.is_ascii() {
                return Err(back("non-ASCII SKU on file (JS toLowerCase)"));
            }
            if patched {
                patched_sku.push((r.id.clone(), s.clone()));
            }
            let k = s.to_ascii_lowercase();
            match sku_groups.iter_mut().find(|g| g.0 == k) {
                Some(g) => g.1.push(r.id.clone()),
                None => sku_groups.push((k, vec![r.id.clone()])),
            }
        }
    }
    for (vid, sku) in &patched_sku {
        if sku_groups.iter().find(|g| g.0 == sku.to_ascii_lowercase()).map_or(0, |g| g.1.len()) > 1 {
            errs.fail(vid, "sku", format!("SKU {sku} is used twice in this sheet"));
        }
    }
    if !patched_sku.is_empty() {
        let mut by_lower: Vec<(String, String)> = Vec::new();
        for (vid, sku) in &patched_sku {
            let k = sku.to_ascii_lowercase();
            match by_lower.iter_mut().find(|b| b.0 == k) {
                Some(b) => b.1 = vid.clone(),
                None => by_lower.push((k, vid.clone())),
            }
        }
        let skus: Vec<String> = patched_sku.iter().map(|p| p.1.clone()).collect();
        let taken = query_c(
            ctx,
            r#"select "sku" from "variant" where ("variant"."archived_at" is null and not ("variant"."id" = any($1)) and "variant"."sku" = any($2))"#,
            &[&id_uuids, &skus],
        )
        .await?;
        for t in taken {
            let Some(s) = t.get::<_, Option<String>>(0) else { continue };
            if !s.is_ascii() {
                return Err(back("non-ASCII SKU on file (JS toLowerCase)"));
            }
            if let Some(owner) = by_lower.iter().find(|b| b.0 == s.to_ascii_lowercase()) {
                errs.fail(&owner.1.clone(), "sku", format!("SKU {s} is already on another variant"));
            }
        }
    }

    // Handles: unique among the sheet's products and against all the others.
    let mut final_handle: Vec<(String, String)> = Vec::new();
    for (_, c) in &current {
        let pid = pid_of(c);
        let h = c.get("handle").and_then(Value::as_str).unwrap_or("").to_string();
        match final_handle.iter_mut().find(|f| f.0 == pid) {
            Some(f) => f.1 = h,
            None => final_handle.push((pid, h)),
        }
    }
    for (pid, patch, _) in &product_patch {
        if let Some(h) = patch.get("handle").and_then(Value::as_str).filter(|h| !h.is_empty()) {
            if let Some(f) = final_handle.iter_mut().find(|f| &f.0 == pid) {
                f.1 = h.to_string();
            }
        }
    }
    let patched_handles: Vec<String> = product_patch.iter().filter_map(|p| p.1.get("handle").and_then(Value::as_str).filter(|h| !h.is_empty()).map(str::to_string)).collect();
    let sheet_products: Vec<Uuid> = final_handle.iter().filter_map(|f| Uuid::parse_str(&f.0).ok()).collect();
    let taken_handles: Vec<String> = if patched_handles.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "handle" from "product" where ("product"."handle" = any($1) and not ("product"."id" = any($2)))"#, &[&patched_handles, &sheet_products])
            .await?
            .iter()
            .map(|r| r.get(0))
            .collect()
    };
    for (pid, patch, vid) in &product_patch {
        let Some(h) = patch.get("handle").and_then(Value::as_str).filter(|h| !h.is_empty()) else { continue };
        let owners = final_handle.iter().filter(|f| f.1 == h).count();
        if owners > 1 {
            errs.fail(vid, "handle", format!("The handle {h} is used twice in this sheet"));
        } else if taken_handles.iter().any(|t| t == h) && final_handle.iter().find(|f| &f.0 == pid).is_some_and(|f| f.1 == h) {
            errs.fail(vid, "handle", format!("The handle {h} is already on another product"));
        }
    }

    // Collections in a cell must be this store's manual ones.
    let mut wanted: Vec<String> = Vec::new();
    for (_, patch, _) in &product_patch {
        for c in patch.get("collectionIds").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
            if !wanted.iter().any(|w| w == c) {
                wanted.push(c.to_string());
            }
        }
    }
    let manual: Vec<String> = if wanted.is_empty() {
        vec![]
    } else {
        let w: Vec<Uuid> = wanted.iter().filter_map(|s| Uuid::parse_str(s).ok()).collect();
        query_c(ctx, r#"select "id"::text from "collection" where ("collection"."id" = any($1) and "collection"."kind" = 'manual')"#, &[&w]).await?.iter().map(|r| r.get(0)).collect()
    };
    for (_, patch, vid) in &product_patch {
        if patch.get("collectionIds").and_then(Value::as_array).is_some_and(|a| a.iter().filter_map(Value::as_str).any(|c| !manual.iter().any(|m| m == c))) {
            errs.fail(vid, "collectionIds", "Unknown or automatic collection");
        }
    }
    let patched_cp: Vec<Uuid> = product_patch.iter().filter(|p| p.1.contains_key("collectionIds")).filter_map(|p| Uuid::parse_str(&p.0).ok()).collect();
    let mut memberships: Vec<(String, String)> = Vec::new();
    if !patched_cp.is_empty() && errs.0.is_empty() {
        memberships = query_c(
            ctx,
            r#"select cp."product_id"::text, cp."collection_id"::text from "collection_product" cp inner join "collection" c on c."id" = cp."collection_id" where (cp."product_id" = any($1) and c."kind" = 'manual')"#,
            &[&patched_cp],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    }

    // Locations in a stock cell must be this store's.
    let mut loc_ids: Vec<String> = Vec::new();
    for r in &rows {
        for (l, _) in &r.stock {
            if !loc_ids.contains(l) {
                loc_ids.push(l.clone());
            }
        }
    }
    let known: Vec<String> = if loc_ids.is_empty() {
        vec![]
    } else {
        let l: Vec<Uuid> = loc_ids.iter().filter_map(|s| Uuid::parse_str(s).ok()).collect();
        query_c(ctx, r#"select "id"::text from "location" where "location"."id" = any($1)"#, &[&l]).await?.iter().map(|r| r.get(0)).collect()
    };
    for r in &rows {
        for (l, _) in &r.stock {
            if !known.contains(l) {
                errs.fail(&r.id, &format!("stock:{l}"), "Unknown location");
            }
        }
    }

    if !errs.0.is_empty() {
        let out = V::obj().set("ok", false).set("errors", V::J(Value::Array(errs.0))).build();
        record_change(ctx, "products.bulkEdit", &i, &out).await;
        return Ok(out);
    }

    let levels: Vec<(String, String, i64)> = query_c(
        ctx,
        r#"select "variant_id"::text, "location_id"::text, "on_hand"::int8 from "inventory_level" where "inventory_level"."variant_id" = any($1)"#,
        &[&id_uuids],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1), r.get(2)))
    .collect();

    let mut undo: Vec<(String, Map<String, Value>)> = Vec::new();
    fn undo_row<'a>(undo: &'a mut Vec<(String, Map<String, Value>)>, vid: &str) -> &'a mut Map<String, Value> {
        if let Some(n) = undo.iter().position(|u| u.0 == vid) {
            return &mut undo[n].1;
        }
        let mut m = Map::new();
        m.insert("variantId".into(), Value::String(vid.to_string()));
        undo.push((vid.to_string(), m));
        &mut undo.last_mut().expect("just pushed").1
    }
    let mut box_edited: Vec<Uuid> = Vec::new();
    let mut costed: Vec<Uuid> = Vec::new();
    let (mut updated_products, mut updated_variants, mut stock_changes) = (0i64, 0i64, 0i64);
    let mut additions: Vec<(Uuid, Uuid)> = Vec::new();

    for (pid, patch, vid) in &product_patch {
        let Some(cur) = cur_of(vid) else { continue };
        let keys: Vec<&str> = PRODUCT_KEYS.iter().copied().filter(|k| patch.contains_key(*k) && differs(patch, cur, k)).collect();
        let mut before: Vec<String> = memberships.iter().filter(|m| &m.0 == pid).map(|m| m.1.clone()).collect();
        before.sort();
        let collections_changed = patch.get("collectionIds").is_some_and(|c| c != &json!(before));
        if keys.is_empty() && !collections_changed {
            continue;
        }
        let product = Uuid::parse_str(pid).map_err(|_| back("product id"))?;
        if !keys.is_empty() {
            let old_handle = cur.get("handle").and_then(Value::as_str).unwrap_or("").to_string();
            let plan = match patch.get("handle").and_then(Value::as_str).filter(|h| !h.is_empty() && keys.contains(&"handle")) {
                Some(h) => super::handle_change::plan_kind(ctx, "product", "/products/", &old_handle, h).await?,
                None => None,
            };
            let mut p: Vec<Param> = Vec::new();
            let mut sets: Vec<String> = Vec::new();
            for k in &keys {
                p.push(cell_param(k, patch.get(*k).unwrap_or(&Value::Null))?);
                sets.push(format!(r#""{}" = ${}"#, product_col(k), p.len()));
            }
            p.push(Box::new(now()));
            sets.push(format!(r#""updated_at" = ${}"#, p.len()));
            p.push(Box::new(product));
            // rust-api-ok: fixed column names from product_col; values are bound
            exec_c(ctx, &format!(r#"update "product" set {} where "product"."id" = ${}"#, sets.join(", "), p.len()), &params(&p)).await?;
            if let Some(plan) = &plan {
                super::handle_change::apply(ctx, plan).await?;
            }
        }
        updated_products += 1;
        let mut undo_product = Map::new();
        for k in &keys {
            undo_product.insert((*k).into(), cur.get(*k).cloned().unwrap_or(Value::Null));
        }
        if collections_changed {
            let wanted_c: Vec<String> = patch["collectionIds"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
            for c in before.iter().filter(|c| !wanted_c.contains(c)) {
                let cid = Uuid::parse_str(c).map_err(|_| back("collection id"))?;
                exec_c(ctx, r#"delete from "collection_product" where ("collection_product"."product_id" = $1 and "collection_product"."collection_id" = $2)"#, &[&product, &cid]).await?;
            }
            for c in wanted_c.iter().filter(|c| !before.contains(c)) {
                additions.push((Uuid::parse_str(c).map_err(|_| back("collection id"))?, product));
            }
            undo_product.insert("collectionIds".into(), json!(before));
        }
        undo_row(&mut undo, vid).insert("product".into(), Value::Object(undo_product));
    }
    // appendToCollections: each at its collection's end, in order.
    if !additions.is_empty() {
        let cids: Vec<Uuid> = additions.iter().map(|a| a.0).collect();
        let last = query_c(ctx, r#"select "collection_id", max("position") from "collection_product" where "collection_product"."collection_id" = any($1) group by "collection_product"."collection_id""#, &[&cids]).await?;
        let mut next: Vec<(Uuid, i32)> = last.iter().map(|r| (r.get(0), r.get::<_, Option<i32>>(1).unwrap_or(-1) + 1)).collect();
        let mut pos: Vec<i32> = Vec::new();
        for (c, _) in &additions {
            let n = match next.iter_mut().find(|x| x.0 == *c) {
                Some(x) => {
                    let p = x.1;
                    x.1 += 1;
                    p
                }
                None => {
                    next.push((*c, 1));
                    0
                }
            };
            pos.push(n);
        }
        let pids: Vec<Uuid> = additions.iter().map(|a| a.1).collect();
        exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "collection_product" ("id", "store_id", "collection_id", "product_id", "position") select {NEW_ID_SQL}, $1, m.cid, m.pid, m.pos from unnest($2::uuid[], $3::uuid[], $4::int[]) with ordinality as m(cid, pid, pos, n) order by m.n on conflict do nothing"#
            ),
            &[&ctx.scope.member.store_id, &cids, &pids, &pos],
        )
        .await?;
    }

    for r in &rows {
        let Some(cur) = cur_of(&r.id) else { continue };
        let variant = Uuid::parse_str(&r.id).map_err(|_| back("variant id"))?;
        if let Some(v) = &r.variant {
            let keys: Vec<&str> = VARIANT_KEYS.iter().copied().filter(|k| v.contains_key(*k) && differs(v, cur, k)).collect();
            if !keys.is_empty() {
                let mut p: Vec<Param> = Vec::new();
                let mut sets: Vec<String> = Vec::new();
                for k in &keys {
                    p.push(cell_param(k, v.get(*k).unwrap_or(&Value::Null))?);
                    sets.push(format!(r#""{}" = ${}"#, variant_col(k), p.len()));
                }
                p.push(Box::new(variant));
                // rust-api-ok: fixed column names from variant_col; values are bound
                exec_c(ctx, &format!(r#"update "variant" set {} where "variant"."id" = ${}"#, sets.join(", "), p.len()), &params(&p)).await?;
                updated_variants += 1;
                if keys.iter().any(|k| PACKAGE_KEYS.contains(k) || *k == "boxPresetId") && !box_edited.contains(&variant) {
                    box_edited.push(variant);
                }
                if keys.contains(&"costPaise") && v.get("costPaise").is_some_and(|c| !c.is_null()) {
                    costed.push(variant);
                }
                let mut u = Map::new();
                for k in &keys {
                    u.insert((*k).into(), cur.get(*k).cloned().unwrap_or(Value::Null));
                }
                undo_row(&mut undo, &r.id).insert("variant".into(), Value::Object(u));
            }
        }
        for (loc, count) in &r.stock {
            let before = levels.iter().find(|l| l.0 == r.id && &l.1 == loc).map_or(0, |l| l.2);
            if before == *count {
                continue;
            }
            let location = Uuid::parse_str(loc).map_err(|_| back("location id"))?;
            // `setStock`: a bundle's row mirrors its parts (nothing changes); a part routes.
            super::kit_writes_c::set_stock(ctx, &variant, &location, *count, &reason, Some("Bulk edit")).await?;
            stock_changes += 1;
            let row = undo_row(&mut undo, &r.id);
            let mut s = row.get("stock").and_then(Value::as_object).cloned().unwrap_or_default();
            s.insert(loc.clone(), json!(before));
            row.insert("stock".into(), Value::Object(s));
        }
    }
    settle_edited_boxes(ctx, &box_edited).await?;

    let edited_products: Vec<String> = undo.iter().filter_map(|u| cur_of(&u.0).map(pid_of)).collect();
    if !costed.is_empty() {
        fill_missing_sale_cost(ctx, &costed, None).await?;
    }
    note_changed(ctx, &edited_products).await?;
    let mut seen: Vec<&String> = Vec::new();
    for p in &edited_products {
        if !seen.contains(&p) {
            seen.push(p);
            outbox(ctx, "product.updated", json!({ "productId": p })).await?;
        }
    }
    let mut live: Vec<String> = Vec::new();
    for (pid, patch, vid) in &product_patch {
        let before = cur_of(vid).and_then(|c| c.get("status")).and_then(Value::as_str);
        let after = patch.get("status").and_then(Value::as_str);
        if after == Some("active") && matches!(before, None | Some("draft")) && !live.contains(pid) {
            live.push(pid.clone());
        }
    }
    if !live.is_empty() && live.len() <= PUBLISHED_EVENT_MAX {
        for p in &live {
            outbox(ctx, "product.published", json!({ "productId": p })).await?;
        }
    }
    // The router re-syncs automatic collections after a save.
    let rules = super::collection_sync::load_rules(ctx).await?;
    super::collection_sync::sync(ctx, &rules).await?;
    let undo_rows: Vec<Value> = undo.into_iter().map(|u| Value::Object(u.1)).collect();
    let out = V::obj()
        .set("ok", true)
        .set("updatedProducts", updated_products)
        .set("updatedVariants", updated_variants)
        .set("stockChanges", stock_changes)
        .set("undo", V::J(Value::Array(undo_rows)))
        .build();
    record_change(ctx, "products.bulkEdit", &i, &out).await;
    Ok(out)
}

// ---- Purchase orders: costs on sold orders -----------------------------------------------------

/// Purchase orders whose landed cost is real enough to give to sold orders.
const COSTED_STATUSES: [&str; 4] = ["ordered", "partially_received", "received", "closed"];

/// `divRound`: half away from zero.
fn div_round(num: i128, den: i128) -> i128 {
    if num >= 0 {
        (2 * num + den) / (2 * den)
    } else {
        -((-2 * num + den) / (2 * den))
    }
}

/// `costingGroup` with its lock: the shipment row, then its orders by id (cancelled left out).
async fn lock_costing_group(ctx: &Ctx<'_>, po: Option<&Uuid>, shipment: Option<&Uuid>) -> R<Vec<Uuid>> {
    costing_group(ctx, po, shipment, true).await
}

/// `costingGroup`: the shipment's live orders, or the one order; `lock` takes the rows in order.
async fn costing_group(ctx: &Ctx<'_>, po: Option<&Uuid>, shipment: Option<&Uuid>, lock: bool) -> R<Vec<Uuid>> {
    let (shipment, solo) = match po {
        Some(id) => {
            let r = query_opt_c(ctx, r#"select "id", "inbound_shipment_id" from "purchase_order" where "purchase_order"."id" = $1"#, &[id])
                .await?
                .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
            (r.get::<_, Option<Uuid>>(1), Some(*id))
        }
        None => (shipment.copied(), None),
    };
    if let Some(s) = &shipment {
        let sql = if lock { r#"select "id" from "inbound_shipment" where "inbound_shipment"."id" = $1 for update"# } else { r#"select "id" from "inbound_shipment" where "inbound_shipment"."id" = $1"# };
        if query_opt_c(ctx, sql, &[s]).await?.is_none() {
            return Err(inventory_error("SHIPMENT_NOT_FOUND", "Inbound shipment not found"));
        }
    }
    let rows = match (&shipment, &solo, lock) {
        (Some(s), _, true) => query_c(ctx, r#"select "id", "status" from "purchase_order" where "purchase_order"."inbound_shipment_id" = $1 order by "purchase_order"."id" asc for update"#, &[s]).await?,
        (Some(s), _, false) => query_c(ctx, r#"select "id", "status" from "purchase_order" where "purchase_order"."inbound_shipment_id" = $1 order by "purchase_order"."id" asc"#, &[s]).await?,
        (None, Some(id), true) => query_c(ctx, r#"select "id", "status" from "purchase_order" where "purchase_order"."id" = $1 order by "purchase_order"."id" asc for update"#, &[id]).await?,
        (None, Some(id), false) => query_c(ctx, r#"select "id", "status" from "purchase_order" where "purchase_order"."id" = $1 order by "purchase_order"."id" asc"#, &[id]).await?,
        _ => vec![],
    };
    Ok(rows.iter().filter(|r| r.get::<_, String>(1) != "cancelled").map(|r| r.get(0)).collect())
}

struct LandedLine {
    po: Uuid,
    variant: Uuid,
    quantity: i64,
    received: i64,
    landed: Option<i64>,
}

async fn landed_lines(ctx: &Ctx<'_>, group: &[Uuid]) -> R<Vec<LandedLine>> {
    let statuses: Vec<String> = COSTED_STATUSES.iter().map(|s| s.to_string()).collect();
    Ok(query_c(
        ctx,
        r#"select l."purchase_order_id", l."variant_id", l."quantity", l."received", l."landed_unit_cost_paise" from "purchase_order_line" l inner join "purchase_order" p on p."id" = l."purchase_order_id" where (l."purchase_order_id" = any($1) and p."status" = any($2))"#,
        &[&group, &statuses],
    )
    .await?
    .iter()
    .map(|r| LandedLine {
        po: r.get(0),
        variant: r.get(1),
        quantity: i64::from(r.get::<_, i32>(2)),
        received: i64::from(r.get::<_, i32>(3)),
        landed: r.get::<_, Option<i32>>(4).map(i64::from),
    })
    .collect())
}

/// `landedCostByVariant`: the unit-weighted average landed cost per variant, in first-seen order.
fn landed_cost_by_variant(lines: &[LandedLine]) -> Vec<(Uuid, i64)> {
    let mut sums: Vec<(Uuid, i128, i128)> = Vec::new();
    for l in lines {
        let Some(cost) = l.landed else { continue };
        let units = i128::from(if l.received > 0 { l.received } else { l.quantity });
        if units <= 0 {
            continue;
        }
        match sums.iter_mut().find(|s| s.0 == l.variant) {
            Some(s) => {
                s.1 += units * i128::from(cost);
                s.2 += units;
            }
            None => sums.push((l.variant, units * i128::from(cost), units)),
        }
    }
    sums.into_iter().map(|(v, value, units)| (v, div_round(value, units) as i64)).collect()
}

/// `costSourceByVariant`: the asked-for order when it holds the variant, else the lowest id.
fn cost_source(lines: &[LandedLine], variant: &Uuid, preferred: Option<&Uuid>) -> Option<Uuid> {
    let mut had: Option<Uuid> = None;
    for l in lines.iter().filter(|l| l.landed.is_some() && l.variant == *variant) {
        if had.is_some() && had.as_ref() == preferred {
            continue;
        }
        if had.is_none() || Some(&l.po) == preferred || had.is_some_and(|h| l.po < h) {
            had = Some(l.po);
        }
    }
    had
}

/// Sold, real orders: not draft, cancelled, test or fully refunded.
const SOLD_ORDER: &str = r#"select o."id" from "order" o where (o."store_id" = $1 and o."is_test" = false and o."status" not in ('draft', 'cancelled') and o."payment_status" <> 'refunded')"#;

/// `purchaseOrders.updatePastOrderCosts` (`updatePastOrderCosts`): answers `{ lines }`.
pub async fn po_update_past_costs(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_update_past_costs"), &i)?;
    let po = if input.get("purchaseOrderId").is_some() { Some(uid_at(&input, "purchaseOrderId")?) } else { None };
    let shipment = if po.is_none() { Some(uid_at(&input, "inboundShipmentId")?) } else { None };
    let group = lock_costing_group(ctx, po.as_ref(), shipment.as_ref()).await?;
    let mut updated: i64 = 0;
    if !group.is_empty() {
        let lines = landed_lines(ctx, &group).await?;
        let store = ctx.scope.member.store_id;
        // An unshipped pre-order still on the estimate copied at sale waits for this stock.
        let pre = super::kit_writes_d::PREORDER_ESTIMATE;
        for (variant, cost) in landed_cost_by_variant(&lines) {
            let source = cost_source(&lines, &variant, po.as_ref());
            let cost32 = i32::try_from(cost).map_err(|_| back("cost out of int range"))?;
            let rows = query_c(
                ctx,
                &format!(
                    // rust-api-ok: SOLD_ORDER is a fixed fragment
                    r#"update "order_line" set "cost_at_sale_paise" = $2, "cost_estimated" = true, "cost_purchase_order_id" = $3 where ("order_line"."store_id" = $1 and "order_line"."variant_id" = $4 and "order_line"."gift_card" = false and ("order_line"."cost_at_sale_paise" is null or ("order_line"."cost_estimated" = true and "order_line"."cost_purchase_order_id" = any($5)) or ({pre})) and "order_line"."cost_at_sale_paise" is distinct from $2 and "order_line"."order_id" in ({SOLD_ORDER})) returning "id""#
                ),
                &[&store, &cost32, &source, &variant, &group],
            )
            .await?;
            updated += rows.len() as i64;
        }
    }
    let out = V::obj().set("lines", updated).build();
    record_change(ctx, "purchaseOrders.updatePastOrderCosts", &i, &out).await;
    Ok(out)
}

/// `purchaseOrders.applyCostToSoldLines` (`applyCostToSoldLines`): answers `{ lines }`.
pub async fn po_apply_cost_sold(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_apply_cost_sold"), &i)?;
    let po = uid_at(&input, "id")?;
    let mut ids: Vec<Uuid> = Vec::new();
    for v in input["lineIds"].as_array().into_iter().flatten() {
        let s = v.as_str().ok_or_else(|| back("lineIds"))?;
        if has_upper(s) {
            return Err(back("upper-case line id (TS compares the strings)"));
        }
        let id = Uuid::parse_str(s).map_err(|_| back("line id"))?;
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let store = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "number", "status" from "purchase_order" where ("purchase_order"."id" = $1 and "purchase_order"."store_id" = $2)"#, &[&po, &store])
        .await?
        .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
    if !COSTED_STATUSES.contains(&row.get::<_, String>(1).as_str()) {
        return Err(inventory_error("PO_NOT_COSTED", "Only an ordered or received purchase order can give its cost to sold orders"));
    }
    let group = lock_costing_group(ctx, Some(&po), None).await?;
    let lines = landed_lines(ctx, &group).await?;
    let costs = landed_cost_by_variant(&lines);
    let mine: Vec<Uuid> = lines.iter().filter(|l| l.po == po).map(|l| l.variant).collect();
    let rows = query_c(
        ctx,
        // rust-api-ok: SOLD_ORDER is a fixed fragment
        &format!(r#"select "order_line"."id", "order_line"."variant_id" from "order_line" where ("order_line"."store_id" = $1 and "order_line"."gift_card" = false and "order_line"."id" = any($2) and "order_line"."order_id" in ({SOLD_ORDER}))"#),
        &[&store, &ids],
    )
    .await?;
    let usable: Vec<(Uuid, Option<Uuid>)> = rows
        .iter()
        .map(|r| (r.get::<_, Uuid>(0), r.get::<_, Option<Uuid>>(1)))
        .filter(|(_, v)| v.is_some_and(|v| mine.contains(&v) && costs.iter().any(|c| c.0 == v)))
        .collect();
    if usable.len() != ids.len() {
        return Err(inventory_error("SOLD_LINE_NOT_ALLOWED", "Some lines are not sold lines of this purchase order\u{2019}s products with a landed cost"));
    }
    let mut updated: i64 = 0;
    for (variant, cost) in &costs {
        let line_ids: Vec<Uuid> = usable.iter().filter(|u| u.1 == Some(*variant)).map(|u| u.0).collect();
        if line_ids.is_empty() {
            continue;
        }
        let cost32 = i32::try_from(*cost).map_err(|_| back("cost out of int range"))?;
        let changed = query_c(
            ctx,
            r#"update "order_line" set "cost_at_sale_paise" = $1, "cost_estimated" = true, "cost_purchase_order_id" = $2 where ("order_line"."store_id" = $3 and "order_line"."id" = any($4)) returning "id""#,
            &[&cost32, &po, &store, &line_ids],
        )
        .await?;
        updated += changed.len() as i64;
    }
    let out = V::obj().set("lines", updated).build();
    record_change(ctx, "purchaseOrders.applyCostToSoldLines", &i, &out).await;
    Ok(out)
}

// ---- inventory.saveScannedCode ----------------------------------------------------------------

/// `cleanSerial`: without control/format characters (`\p{C}`), trimmed.
fn clean_serial(raw: &str) -> String {
    let re = regex::Regex::new(r"\p{C}").expect("re");
    super::input::js_trim(&re.replace_all(raw, "")).to_string()
}

fn sha256_hex(s: &str) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `ScannedCodeError`: the code plus what the screen shows beside the message.
fn scanned_error(code: &str, msg: String, details: Value) -> Out {
    let mut data = json!({ "code": code });
    if let (Some(d), Some(extra)) = (data.as_object_mut(), details.as_object()) {
        for (k, v) in extra {
            d.insert(k.clone(), v.clone());
        }
    }
    Out::Err(crate::rpc::RpcError::new("BAD_REQUEST", 400, msg).with_data(data))
}

/// `inventory.saveScannedCode` (`saveScannedCode` inside `oncePerRequest`, the run-once ledger).
pub async fn inventory_save_scanned_code(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inventory_save_scanned_code"), &i)?;
    let add = input.get("add").filter(|a| a.is_object()).cloned();
    if add.is_some() && (!ctx.scope.can("inventory.write") || ctx.scope.must_ask("inventory.write")) {
        return Err(back("adding units: inventory access or its approval (TS answers)"));
    }
    let request_id = uid_at(&input, "requestId")?;
    let variant = uid_at(&input, "variantId")?;
    let raw_request = s_at(&input, "requestId").unwrap_or_default().to_string();
    let raw_variant = s_at(&input, "variantId").unwrap_or_default().to_string();
    if has_upper(&raw_request) || has_upper(&raw_variant) {
        return Err(back("upper-case ids (TS hashes and locks the strings)"));
    }
    let code = clean_serial(s_at(&input, "code").unwrap_or_default());
    if code.is_empty() {
        return Err(inventory_error("CODE_EMPTY", "Scan or type a code."));
    }
    if !code.is_ascii() {
        return Err(back("non-ASCII code (JS toLowerCase)"));
    }
    let expected: Option<String> = s_at(&input, "expectedBarcode").map(str::to_string);
    let (location, units) = match &add {
        Some(a) => {
            let raw_loc = s_at(a, "locationId").unwrap_or_default();
            if has_upper(raw_loc) {
                return Err(back("upper-case location id"));
            }
            (Some(uid_at(a, "locationId")?), a.get("units").and_then(Value::as_i64))
        }
        None => (None, None),
    };
    let store = ctx.scope.member.store_id;
    let asked = json!({
        "variantId": raw_variant,
        "code": code,
        "expectedBarcode": expected,
        "add": match &location { Some(l) => json!({ "locationId": l.to_string(), "units": units }), None => Value::Null },
    });
    let hash = sha256_hex(&serde_json::to_string(&asked).map_err(|_| back("hash input"))?);
    query_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&format!("stock_request:{store}:{raw_request}")]).await?;
    let before = query_opt_c(
        ctx,
        r#"select "kind", "input_hash", "answer" from "stock_request" where ("stock_request"."store_id" = $1 and "stock_request"."request_id" = $2)"#,
        &[&store, &request_id],
    )
    .await?;
    if let Some(b) = before {
        if b.get::<_, String>(0) != "save_scanned_code" || b.get::<_, String>(1) != hash {
            return Err(inventory_error("REQUEST_ID_USED", "This was already saved with other details. Scan the code again."));
        }
        let mut answer = b.get::<_, Value>(2);
        if let Some(o) = answer.as_object_mut() {
            o.insert("replayed".into(), Value::Bool(true));
        }
        return Ok(V::J(answer));
    }
    // The same new code put on two variants at once: the second waits and is told who has it.
    query_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&format!("barcode:{store}:{}", code.to_ascii_lowercase())]).await?;
    let t = query_opt_c(
        ctx,
        r#"select p."id"::text, p."title", v."title", v."barcode", v."track_inventory" from "variant" v inner join "product" p on p."id" = v."product_id"
           where (v."id" = $1 and v."store_id" = $2 and v."archived_at" is null and p."status" <> 'archived' and p."is_system_test" = false) for no key update of v"#,
        &[&variant, &store],
    )
    .await?
    .ok_or_else(|| inventory_error("VARIANT_NOT_FOUND", "This product was not found."))?;
    let product: String = t.get(0);
    let name = super::products::item_label(&t.get::<_, String>(1), &t.get::<_, String>(2));
    let barcode: Option<String> = t.get::<_, Option<String>>(3).filter(|b| !b.is_empty());
    let tracks: bool = t.get(4);
    let made_from_others = query_opt_c(ctx, r#"select 1 from "variant_component" where "variant_component"."variant_id" = $1 limit 1"#, &[&variant]).await?.is_some();
    if barcode.as_deref() != Some(code.as_str()) {
        if barcode != expected.clone().filter(|e| !e.is_empty()) {
            let msg = match &barcode {
                Some(b) => format!("{name} now has the barcode {b}."),
                None => format!("The barcode of {name} was removed."),
            };
            return Err(scanned_error("BARCODE_CHANGED", msg, json!({ "barcode": barcode })));
        }
        let wanted = code.to_ascii_lowercase();
        let other = query_opt_c(
            ctx,
            r#"select p."title", v."title" from "variant" v inner join "product" p on p."id" = v."product_id"
               where (v."store_id" = $1 and v."id" <> $2 and v."archived_at" is null and p."status" <> 'archived' and p."is_system_test" = false
                 and (lower(trim(v."barcode")) = $3 or lower(trim(v."sku")) = $3)) limit 1"#,
            &[&store, &variant, &wanted],
        )
        .await?;
        if let Some(o) = other {
            let variant_name = super::products::item_label(&o.get::<_, String>(0), &o.get::<_, String>(1));
            return Err(scanned_error("BARCODE_TAKEN", format!("{variant_name} already has the code {code}."), json!({ "variantName": variant_name })));
        }
        exec_c(ctx, r#"update "variant" set "barcode" = $1 where "variant"."id" = $2"#, &[&code, &variant]).await?;
        note_changed(ctx, &[product.clone()]).await?;
        outbox(ctx, "product.updated", json!({ "productId": product })).await?;
    }
    let answer = match (location, units) {
        (Some(loc), Some(n)) => {
            if made_from_others {
                return Err(inventory_error("MADE_FROM_OTHERS", format!("{name} is made from other items. Add the stock on those items.")));
            }
            if !tracks {
                return Err(inventory_error("STOCK_NOT_TRACKED", format!("Stock is not counted for {name}. Turn on stock tracking first.")));
            }
            if query_opt_c(ctx, r#"select 1 from "location" where "location"."id" = $1"#, &[&loc]).await?.is_none() {
                return Err(inventory_error("LOCATION_NOT_FOUND", "Location not found"));
            }
            let rules = super::kit_writes_c::stock_rules(ctx).await?;
            let on_hand = super::kit_writes_c::adjust_stock(ctx, &variant, &loc, n, "received", None).await?;
            let answer = json!({ "barcode": code, "onHand": on_hand });
            store_answer(ctx, &request_id, &hash, &answer).await?;
            super::collection_sync::sync(ctx, &rules).await?;
            answer
        }
        _ => {
            let answer = json!({ "barcode": code, "onHand": Value::Null });
            store_answer(ctx, &request_id, &hash, &answer).await?;
            answer
        }
    };
    let mut out = answer;
    out["replayed"] = Value::Bool(false);
    let out = V::J(out);
    let note = Note { before: Value::Null, after: Value::Null, label: Some(code.clone()), resource_id: Some(raw_variant.clone()) };
    record_change_noted(ctx, "inventory.saveScannedCode", &i, &out, Some(note)).await;
    Ok(out)
}

async fn store_answer(ctx: &Ctx<'_>, request: &Uuid, hash: &str, answer: &Value) -> R<()> {
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "stock_request" ("id", "store_id", "request_id", "kind", "input_hash", "answer") values ({NEW_ID_SQL}, $1, $2, 'save_scanned_code', $3, $4)"#
        ),
        &[&ctx.scope.member.store_id, request, &hash, answer],
    )
    .await?;
    Ok(())
}

// ---- Round 10: inbound shipments ------------------------------------------------------------

/// `findOrder` (inbound-shipments.ts): status and shipment, or `PO_NOT_FOUND`.
async fn find_order(ctx: &Ctx<'_>, id: &Uuid) -> R<(String, Option<Uuid>)> {
    let r = query_opt_c(ctx, r#"select "status", "inbound_shipment_id" from "purchase_order" where "purchase_order"."id" = $1"#, &[id])
        .await?
        .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
    Ok((r.get(0), r.get(1)))
}

/// `recost` of a group, handing back when a charge (the order's or the shipment's) must be split.
async fn recost_group(ctx: &Ctx<'_>, orders: Vec<Uuid>, shipment: Option<&Uuid>) -> R<()> {
    if let Some(s) = shipment {
        if query_opt_c(ctx, r#"select 1 from "purchase_charge" where "purchase_charge"."inbound_shipment_id" = $1 limit 1"#, &[s]).await?.is_some() {
            return Err(back("charges on the shipment (TS splits them)"));
        }
    }
    super::kit_writes_d::recost(ctx, &super::kit_writes_d::Group { order_ids: orders }).await?;
    Ok(())
}

/// `inboundShipments.delete` (`deleteInboundShipment`): only an empty shipment goes.
pub async fn inbound_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbound_delete"), &i)?;
    let id = uid_at(&input, "id")?;
    let group = lock_costing_group(ctx, None, Some(&id)).await?;
    let any = query_opt_c(ctx, r#"select "id" from "purchase_order" where "purchase_order"."inbound_shipment_id" = $1 limit 1"#, &[&id]).await?;
    if any.is_some() || !group.is_empty() {
        return Err(inventory_error("SHIPMENT_NOT_EMPTY", "Remove its purchase orders before deleting this shipment"));
    }
    exec_c(ctx, r#"delete from "inbound_shipment" where "inbound_shipment"."id" = $1"#, &[&id]).await?;
    let out = crate::rpc::undefined();
    record_change(ctx, "inboundShipments.delete", &i, &out).await;
    Ok(out)
}

/// `inboundShipments.attach` (`attachPurchaseOrder`): both groups are recosted.
pub async fn inbound_attach(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbound_attach"), &i)?;
    let shipment = uid_at(&input, "id")?;
    let po = uid_at(&input, "purchaseOrderId")?;
    let (status, current) = find_order(ctx, &po).await?;
    if status == "cancelled" {
        return Err(inventory_error("PO_CANCELLED", "This purchase order is cancelled"));
    }
    if current != Some(shipment) {
        lock_costing_group(ctx, None, Some(&shipment)).await?;
        if let Some(prev) = &current {
            lock_costing_group(ctx, None, Some(prev)).await?;
        }
        exec_c(ctx, r#"update "purchase_order" set "inbound_shipment_id" = $1, "updated_at" = $2 where "purchase_order"."id" = $3"#, &[&shipment, &now(), &po]).await?;
        let g = lock_costing_group(ctx, None, Some(&shipment)).await?;
        recost_group(ctx, g, Some(&shipment)).await?;
        if let Some(prev) = &current {
            let g = lock_costing_group(ctx, None, Some(prev)).await?;
            recost_group(ctx, g, Some(prev)).await?;
        }
    }
    let out = crate::rpc::undefined();
    record_change(ctx, "inboundShipments.attach", &i, &out).await;
    Ok(out)
}

/// `inboundShipments.detach` (`detachPurchaseOrder`): the order keeps only its own charges.
pub async fn inbound_detach(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbound_detach"), &i)?;
    let po = uid_at(&input, "purchaseOrderId")?;
    let (_, current) = find_order(ctx, &po).await?;
    if let Some(s) = &current {
        lock_costing_group(ctx, None, Some(s)).await?;
        exec_c(ctx, r#"update "purchase_order" set "inbound_shipment_id" = null, "updated_at" = $1 where "purchase_order"."id" = $2"#, &[&now(), &po]).await?;
        let g = lock_costing_group(ctx, None, Some(s)).await?;
        recost_group(ctx, g, Some(s)).await?;
        let g = lock_costing_group(ctx, Some(&po), None).await?;
        recost_group(ctx, g, None).await?;
    }
    let out = crate::rpc::undefined();
    record_change(ctx, "inboundShipments.detach", &i, &out).await;
    Ok(out)
}

/// `inboundShipments.outstanding` (`shipmentOutstanding`): units still to come per order.
pub async fn inbound_outstanding(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbound_delete"), &i)?;
    let id = uid_at(&input, "id")?;
    let o = shipment_outstanding(ctx, &id).await?;
    let total: i64 = o.orders.iter().map(|(_, _, ls)| ls.iter().map(|l| l.1).sum::<i64>()).sum();
    let orders: Vec<V> = o
        .orders
        .iter()
        .map(|(pid, number, open)| {
            V::obj()
                .set("id", pid.to_string())
                .set("number", *number)
                .set("units", open.iter().map(|l| l.1).sum::<i64>())
                .set("lines", V::A(open.iter().map(|(l, n)| V::obj().set("lineId", l.to_string()).set("outstanding", *n).build()).collect()))
                .build()
        })
        .collect();
    let drafts: Vec<V> = o.drafts.iter().map(|(id, n)| V::obj().set("id", id.to_string()).set("number", *n).build()).collect();
    let out = V::obj().set("orders", V::A(orders)).set("units", total).set("drafts", V::A(drafts)).set("liveOrders", o.live).build();
    // TS counts it as a change (not a read path), so it lands in the activity log.
    record_change(ctx, "inboundShipments.outstanding", &i, &out).await;
    Ok(out)
}

struct Outstanding {
    /// (order, number, open lines (line, units)) of orders with something left to come.
    orders: Vec<(Uuid, i32, Vec<(Uuid, i64)>)>,
    drafts: Vec<(Uuid, i32)>,
    live: i64,
}

/// `shipmentOutstanding`: per live order, its lines with units still to come; drafts listed apart.
async fn shipment_outstanding(ctx: &Ctx<'_>, id: &Uuid) -> R<Outstanding> {
    let store = ctx.scope.member.store_id;
    let others = query_c(
        ctx,
        r#"select "id", "number", "status" from "purchase_order" where ("purchase_order"."store_id" = $1 and "purchase_order"."inbound_shipment_id" = $2 and "purchase_order"."status" <> 'cancelled') order by "purchase_order"."number""#,
        &[&store, id],
    )
    .await?;
    let mut orders = Vec::new();
    for p in others.iter().filter(|p| matches!(p.get::<_, String>(2).as_str(), "ordered" | "partially_received")) {
        let pid: Uuid = p.get(0);
        // `loadPurchaseOrder` takes the order's row lock.
        query_c(ctx, r#"select "id" from "purchase_order" where "purchase_order"."id" = $1 for update"#, &[&pid]).await?;
        let lines = query_c(
            ctx,
            r#"select "id", greatest(0, "quantity" - "received" - coalesce("rejected", 0))::int8 from "purchase_order_line" where "purchase_order_line"."purchase_order_id" = $1 order by "purchase_order_line"."id" asc"#,
            &[&pid],
        )
        .await?;
        let open: Vec<(Uuid, i64)> = lines.iter().map(|l| (l.get::<_, Uuid>(0), l.get::<_, i64>(1))).filter(|l| l.1 > 0).collect();
        if !open.is_empty() {
            orders.push((pid, p.get::<_, i32>(1), open));
        }
    }
    let drafts = others.iter().filter(|p| p.get::<_, String>(2) == "draft").map(|p| (p.get::<_, Uuid>(0), p.get::<_, i32>(1))).collect();
    Ok(Outstanding { orders, drafts, live: others.len() as i64 })
}

/// `inboundShipments.receive` (`receiveInboundShipment`, "Mark as delivered"): every outstanding
/// unit of every order on the shipment comes in as accepted, then the shipment is delivered.
pub async fn inbound_receive(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbound_delete"), &i)?;
    let id = uid_at(&input, "id")?;
    let store = ctx.scope.member.store_id;
    let number: i32 = query_opt_c(ctx, r#"select "number" from "inbound_shipment" where ("inbound_shipment"."id" = $1 and "inbound_shipment"."store_id" = $2)"#, &[&id, &store])
        .await?
        .ok_or_else(|| inventory_error("SHIPMENT_NOT_FOUND", "Inbound shipment not found"))?
        .get(0);
    let found = shipment_outstanding(ctx, &id).await?;
    if !found.drafts.is_empty() {
        let names: Vec<String> = found.drafts.iter().map(|d| format!("#PO{}", d.1)).collect();
        let one = found.drafts.len() == 1;
        return Err(inventory_error(
            "SHIPMENT_HAS_DRAFTS",
            format!(
                "{} {} still a draft. Mark {} as ordered first, then mark the shipment delivered.",
                names.join(", "),
                if one { "is" } else { "are" },
                if one { "it" } else { "them" }
            ),
        ));
    }
    if found.live == 0 {
        return Err(inventory_error("SHIPMENT_NO_ORDERS", "Add the purchase orders this shipment carries before marking it delivered"));
    }
    let note = format!("Inbound shipment #IS{number} marked delivered");
    let (mut units, mut promised) = (0i64, 0i64);
    for (po, _, lines) in &found.orders {
        let wanted: Vec<(Uuid, i64, i64)> = lines.iter().map(|(l, n)| (*l, *n, 0)).collect();
        let (_, u, p) = super::kit_writes_d::receive_core(ctx, po, &wanted, Some(note.clone())).await?;
        units += u;
        promised += p;
    }
    // Also covers a shipment whose orders were all received already, or that has none left open.
    super::kit_writes_d::sync_shipment_arrival(ctx, &id).await?;
    let out = V::obj().set("orders", found.orders.len() as i64).set("units", units).set("promised", promised).build();
    record_change(ctx, "inboundShipments.receive", &i, &out).await;
    Ok(out)
}

/// `purchaseOrders.soldLines` (`soldLinesForPurchaseOrder`): sold lines of this order's variants,
/// newest first (500 at most), their cost now and the cost this order would give them.
pub async fn po_sold_lines(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbound_delete"), &i)?;
    let po = uid_at(&input, "id")?;
    let store = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "number", "status" from "purchase_order" where ("purchase_order"."id" = $1 and "purchase_order"."store_id" = $2)"#, &[&po, &store])
        .await?
        .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
    let number: i32 = row.get(0);
    if !COSTED_STATUSES.contains(&row.get::<_, String>(1).as_str()) {
        return Err(inventory_error("PO_NOT_COSTED", "Only an ordered or received purchase order can give its cost to sold orders"));
    }
    let group = costing_group(ctx, Some(&po), None, false).await?;
    let lines = landed_lines(ctx, &group).await?;
    let costs = landed_cost_by_variant(&lines);
    let mut mine: Vec<Uuid> = Vec::new();
    for l in lines.iter().filter(|l| l.po == po) {
        if !mine.contains(&l.variant) {
            mine.push(l.variant);
        }
    }
    if mine.is_empty() {
        let out = V::obj().set("purchaseOrderNumber", number).set("lines", V::A(vec![])).set("capped", false).build();
        record_change(ctx, "purchaseOrders.soldLines", &i, &out).await;
        return Ok(out);
    }
    let rows = query_c(
        ctx,
        r#"select ol."id", o."id", o."number", o."placed_at", ol."title", ol."variant_title", ol."quantity", ol."variant_id", o."fulfillment_status", ol."cost_at_sale_paise", ol."cost_estimated", ol."cost_purchase_order_id"
           from "order_line" ol inner join "order" o on o."id" = ol."order_id"
           where (o."store_id" = $1 and o."is_test" = false and o."status" not in ('draft', 'cancelled') and o."payment_status" <> 'refunded' and ol."store_id" = $1 and ol."gift_card" = false and ol."variant_id" = any($2))
           order by o."placed_at" desc, o."number" desc limit 500"#,
        &[&store, &mine],
    )
    .await?;
    let mut sources: Vec<Uuid> = Vec::new();
    for r in &rows {
        if let Some(s) = r.get::<_, Option<Uuid>>(11) {
            if !sources.contains(&s) {
                sources.push(s);
            }
        }
    }
    let numbers: Vec<(Uuid, i32)> = if sources.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "id", "number" from "purchase_order" where ("purchase_order"."store_id" = $1 and "purchase_order"."id" = any($2))"#, &[&store, &sources])
            .await?
            .iter()
            .map(|r| (r.get(0), r.get(1)))
            .collect()
    };
    let capped = rows.len() == 500;
    let out: Vec<V> = rows
        .iter()
        .map(|r| {
            let variant: Uuid = r.get(7);
            let source: Option<Uuid> = r.get(11);
            let estimated: bool = r.get(10);
            V::obj()
                .set("lineId", r.get::<_, Uuid>(0).to_string())
                .set("orderId", r.get::<_, Uuid>(1).to_string())
                .set("orderNumber", r.get::<_, i32>(2))
                .set("placedAt", r.get::<_, chrono::DateTime<chrono::Utc>>(3))
                .set("title", r.get::<_, Option<String>>(4).map_or(V::Null, V::from))
                .set("variantTitle", r.get::<_, Option<String>>(5).map_or(V::Null, V::from))
                .set("quantity", r.get::<_, i32>(6))
                .set("fulfillmentStatus", r.get::<_, String>(8))
                .set("costAtSalePaise", r.get::<_, Option<i32>>(9).map_or(V::Null, V::from))
                .set("costEstimated", estimated)
                .set("costPurchaseOrderId", source.map_or(V::Null, |s| V::from(s.to_string())))
                .set("costPurchaseOrderNumber", source.and_then(|s| numbers.iter().find(|n| n.0 == s).map(|n| n.1)).map_or(V::Null, V::from))
                .set("newCostPaise", costs.iter().find(|c| c.0 == variant).map_or(V::Null, |c| V::from(c.1)))
                .set("linked", estimated && source.is_some_and(|s| group.contains(&s)))
                .build()
        })
        .collect();
    let out = V::obj().set("purchaseOrderNumber", number).set("lines", V::A(out)).set("capped", capped).build();
    record_change(ctx, "purchaseOrders.soldLines", &i, &out).await;
    Ok(out)
}

// ---- Round 10: customers ----------------------------------------------------------------------

/// `customers.delete` (`deleteCustomer`): refused (answered, not thrown) while orders point at it.
pub async fn customers_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbound_delete"), &i)?;
    let id = uid_at(&input, "id")?;
    let orders: i64 = query_opt_c(ctx, r#"select count(*)::int8 from "order" where "order"."customer_id" = $1"#, &[&id]).await?.map_or(0, |r| r.get(0));
    let out = if orders > 0 {
        V::obj().set("deleted", false).set("orders", orders).build()
    } else {
        exec_c(ctx, r#"delete from "metafield" where ("metafield"."owner_type" = 'customer' and "metafield"."owner_id" = $1)"#, &[&id]).await?;
        exec_c(ctx, r#"delete from "customer" where "customer"."id" = $1"#, &[&id]).await?;
        V::obj().set("deleted", true).set("orders", 0i64).build()
    };
    record_change(ctx, "customers.delete", &i, &out).await;
    Ok(out)
}

/// `parseCustomerPrivacySettings(store.preferences)`.
async fn privacy_settings(ctx: &Ctx<'_>) -> R<Value> {
    let prefs: Value = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get::<_, Option<Value>>(0))
        .unwrap_or(Value::Null);
    let empty = json!({});
    let prefs = if prefs.is_object() || prefs.is_array() { &prefs } else { &empty };
    let raw = match prefs.get("customerPrivacy") {
        None => {
            let legacy = prefs.get("privacy").and_then(|p| p.get("message")).and_then(Value::as_str).unwrap_or("");
            json!({ "bannerMessage": legacy })
        }
        Some(Value::Null) => json!({}),
        Some(v) => v.clone(),
    };
    match super::zparse::safe_parse(zprog!("customer_privacy"), &raw) {
        Ok(Some(v)) => Ok(v),
        Ok(None) => Ok(crate::konst!("default_customer_privacy").clone()),
        Err(w) => Err(back(format!("privacy settings: {w}"))),
    }
}

async fn write_privacy(ctx: &Ctx<'_>, next: &Value) -> R<()> {
    let patch = json!({ "customerPrivacy": next });
    exec_c(
        ctx,
        r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || $1::jsonb where "store"."id" = $2"#,
        &[&patch, &ctx.scope.member.store_id],
    )
    .await
    .map(|_| ())
}

fn privacy_value(cur: &Value, message: Value, version: Value, regions: Value, days: Value) -> Value {
    let _ = cur;
    json!({ "bannerMessage": message, "bannerVersion": version, "bannerRegions": regions, "requestDueDays": days })
}

/// `customerPrivacy.saveSettings`: banner text, request window, banner regions.
pub async fn privacy_save_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_privacy_save_settings"), &i)?;
    let current = privacy_settings(ctx).await?;
    let regions = input.get("bannerRegions").filter(|r| !r.is_null()).cloned().unwrap_or_else(|| current["bannerRegions"].clone());
    let next = privacy_value(&current, input["bannerMessage"].clone(), current["bannerVersion"].clone(), regions, input["requestDueDays"].clone());
    write_privacy(ctx, &next).await?;
    let detail = json!({
        "requestDueDays": next["requestDueDays"],
        "bannerRegions": next["bannerRegions"],
        "bannerMessageChanged": next["bannerMessage"] != current["bannerMessage"],
    });
    super::kit_writes_f::privacy_event(ctx, None, None, "settings.saved", detail, now()).await?;
    let out = V::J(next);
    record_change(ctx, "customerPrivacy.saveSettings", &i, &out).await;
    Ok(out)
}

/// `customerPrivacy.askConsentAgain`: the banner version moves on, so everyone is asked again.
pub async fn privacy_ask_again(ctx: &Ctx<'_>, i: In) -> R<V> {
    let current = privacy_settings(ctx).await?;
    let version = current["bannerVersion"].as_i64().ok_or_else(|| back("banner version"))? + 1;
    let next = privacy_value(&current, current["bannerMessage"].clone(), json!(version), current["bannerRegions"].clone(), current["requestDueDays"].clone());
    write_privacy(ctx, &next).await?;
    super::kit_writes_f::privacy_event(ctx, None, None, "settings.saved", json!({ "bannerVersion": version }), now()).await?;
    let out = V::J(next);
    record_change(ctx, "customerPrivacy.askConsentAgain", &i, &out).await;
    Ok(out)
}

// ---- products.import: the Shopify product CSV (import-csv.ts + bulk.ts) ---------------------

const MAX_OPTIONS: usize = 3;
const MAX_VARIANTS: usize = 100;

/// `parseCsv`: RFC 4180 split (quoted fields hold commas, newlines and doubled quotes); rows of
/// blank cells only are dropped.
pub(super) fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let source = text.strip_prefix('\u{feff}').unwrap_or(text);
    let chars: Vec<char> = source.chars().collect();
    let (mut rows, mut row, mut field, mut quoted) = (Vec::new(), Vec::new(), String::new(), false);
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if quoted {
            if ch == '"' {
                if chars.get(i + 1) == Some(&'"') {
                    field.push('"');
                    i += 1;
                } else {
                    quoted = false;
                }
            } else {
                field.push(ch);
            }
        } else if ch == '"' {
            quoted = true;
        } else if ch == ',' {
            row.push(std::mem::take(&mut field));
        } else if ch == '\n' || ch == '\r' {
            if ch == '\r' && chars.get(i + 1) == Some(&'\n') {
                i += 1;
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else {
            field.push(ch);
        }
        i += 1;
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows.into_iter().filter(|r: &Vec<String>| r.iter().any(|c| !js_trim(c).is_empty())).collect()
}

/// `value.replace(/[^0-9.-]/g, '')`.
fn number_chars(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit() || *c == '.' || *c == '-').collect()
}

/// `Math.round`: halves go up.
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `Number(s)` for digits, dots and minus signs only; None is NaN.
fn js_number(s: &str) -> Option<f64> {
    if s.is_empty() {
        return Some(0.0);
    }
    let b = s.strip_prefix('-').unwrap_or(s);
    let ok = match b.split_once('.') {
        Some((w, f)) => (!w.is_empty() || !f.is_empty()) && w.bytes().all(|c| c.is_ascii_digit()) && f.bytes().all(|c| c.is_ascii_digit()),
        None => !b.is_empty() && b.bytes().all(|c| c.is_ascii_digit()),
    };
    if !ok {
        return None;
    }
    s.parse::<f64>().ok().filter(|n| n.is_finite())
}

/// `parseRupees`: plain rupees text → paise (None when it is not one).
fn parse_rupees(text: &str) -> Option<i64> {
    let t = js_trim(text);
    let ok = match t.split_once('.') {
        Some((w, f)) => (!w.is_empty() || !f.is_empty()) && w.bytes().all(|c| c.is_ascii_digit()) && f.bytes().all(|c| c.is_ascii_digit()),
        None => !t.is_empty() && t.bytes().all(|c| c.is_ascii_digit()),
    };
    if !ok {
        return None;
    }
    let body = t.strip_suffix('.').unwrap_or(t);
    let n = format!("{body}e2").parse::<f64>().ok().filter(|n| n.is_finite())?;
    let paise = js_round(n);
    (paise.abs() <= 9_007_199_254_740_991.0).then_some(paise as i64)
}

/// `csvPaise`: "₹1,299.00" → 129900.
fn csv_paise(v: &str) -> Option<i64> {
    parse_rupees(&number_chars(v))
}

/// `toInt`.
fn to_int(v: &str) -> Option<i64> {
    if js_trim(v).is_empty() {
        return None;
    }
    js_number(&number_chars(v)).map(|n| js_round(n) as i64)
}

/// `toBool`.
fn to_bool(v: &str, fallback: bool) -> bool {
    let v = js_trim(v).to_lowercase();
    if v.is_empty() {
        return fallback;
    }
    matches!(v.as_str(), "true" | "yes" | "1" | "active")
}

/// `toStatus`.
fn to_status(published: &str, status: &str) -> &'static str {
    match js_trim(status).to_lowercase().as_str() {
        "active" => return "active",
        "draft" => return "draft",
        "archived" => return "archived",
        _ => {}
    }
    if js_trim(published).is_empty() {
        return "draft";
    }
    if to_bool(published, false) {
        "active"
    } else {
        "draft"
    }
}

/// `splitTags`.
fn split_tags(v: &str) -> Vec<String> {
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for raw in v.split(',') {
        let tag = js_trim(raw);
        let key = tag.to_lowercase();
        if tag.is_empty() || seen.contains(&key) {
            continue;
        }
        seen.push(key);
        out.push(tag.to_string());
    }
    out
}

/// `variantTitle`.
fn import_variant_title(values: &[String]) -> String {
    let parts: Vec<&str> = values.iter().map(|v| js_trim(v)).filter(|v| !v.is_empty()).collect();
    if parts.is_empty() {
        "Default".into()
    } else {
        parts.join(" / ")
    }
}

struct CsvRow<'a> {
    columns: &'a [String],
    cells: &'a [String],
}

impl CsvRow<'_> {
    fn get(&self, column: &str) -> &str {
        match self.columns.iter().position(|c| c == column) {
            Some(at) => self.cells.get(at).map_or("", String::as_str),
            None => "",
        }
    }
    /// `a || b` on the raw cells.
    fn either(&self, a: &str, b: &str) -> &str {
        let first = self.get(a);
        if first.is_empty() {
            self.get(b)
        } else {
            first
        }
    }
}

struct ImportVariant {
    option_values: Vec<String>,
    sku: Option<String>,
    barcode: Option<String>,
    price: i64,
    mrp: Option<i64>,
    cost: Option<i64>,
    taxable: bool,
    track: bool,
    requires_shipping: Option<bool>,
    grams: Option<i64>,
    on_hand: i64,
}

struct ImportProduct {
    handle: String,
    title: String,
    description_html: Option<String>,
    vendor: Option<String>,
    product_type: Option<String>,
    tags: Vec<String>,
    status: &'static str,
    seo_title: Option<String>,
    seo_description: Option<String>,
    option_names: Vec<String>,
    variants: Vec<ImportVariant>,
}

fn non_blank(s: &str) -> Option<String> {
    let t = js_trim(s);
    (!t.is_empty()).then(|| t.to_string())
}

fn import_option_names(row: &CsvRow) -> Vec<String> {
    let mut names = Vec::new();
    for n in 1..=MAX_OPTIONS {
        let name = js_trim(row.get(&format!("option{n} name")));
        if name.is_empty() || name.to_lowercase() == "title" {
            break;
        }
        names.push(name.to_string());
    }
    names
}

fn import_option_values(row: &CsvRow, count: usize) -> Vec<String> {
    let mut values = Vec::new();
    for n in 1..=count {
        let value = js_trim(row.get(&format!("option{n} value")));
        if value.is_empty() || value.to_lowercase() == "default title" {
            break;
        }
        values.push(value.to_string());
    }
    values
}

fn read_variant(row: &CsvRow, names: usize) -> ImportVariant {
    let shipping = row.get("variant requires shipping");
    ImportVariant {
        option_values: import_option_values(row, names),
        sku: non_blank(row.get("variant sku")),
        barcode: non_blank(row.get("variant barcode")),
        price: csv_paise(row.get("variant price")).unwrap_or(0),
        mrp: csv_paise(row.get("variant compare at price")),
        cost: csv_paise(row.either("variant cost", "cost per item")),
        taxable: to_bool(row.get("variant taxable"), true),
        requires_shipping: (!js_trim(shipping).is_empty()).then(|| to_bool(shipping, true)),
        track: js_trim(row.get("variant inventory tracker")).to_lowercase() != "not tracked",
        grams: to_int(row.get("variant grams")),
        on_hand: to_int(row.get("variant inventory qty")).unwrap_or(0).max(0),
    }
}

/// `parseProductCsv`, products only (the issues and ignored columns are the preview's).
fn parse_product_csv(text: &str) -> Vec<ImportProduct> {
    let rows = parse_csv(text);
    let Some(header) = rows.first() else { return vec![] };
    let columns: Vec<String> = header.iter().map(|h| js_trim(h).to_lowercase()).collect();
    if !columns.iter().any(|c| c == "handle") {
        return vec![];
    }
    let mut products: Vec<ImportProduct> = Vec::new();
    for cells in rows.iter().skip(1) {
        let row = CsvRow { columns: &columns, cells };
        let handle = js_trim(row.get("handle")).to_string();
        if handle.is_empty() {
            continue;
        }
        let title = js_trim(row.get("title")).to_string();
        let Some(at) = products.iter().position(|p| p.handle == handle) else {
            if title.is_empty() {
                continue;
            }
            let names = import_option_names(&row);
            let first = read_variant(&row, names.len());
            products.push(ImportProduct {
                handle,
                title,
                description_html: non_blank(row.either("body (html)", "body")),
                vendor: non_blank(row.get("vendor")),
                product_type: non_blank(row.either("type", "product type")),
                tags: split_tags(row.get("tags")),
                status: to_status(row.get("published"), row.get("status")),
                seo_title: non_blank(row.get("seo title")),
                seo_description: non_blank(row.get("seo description")),
                option_names: names,
                variants: vec![first],
            });
            continue;
        };
        let existing = &mut products[at];
        let values = import_option_values(&row, existing.option_names.len());
        // An image-only row repeats the handle and nothing else; it adds no variant.
        let has_variant = !js_trim(row.get("variant price")).is_empty() || !js_trim(row.get("variant sku")).is_empty() || !values.is_empty();
        if !has_variant || existing.variants.len() >= MAX_VARIANTS {
            continue;
        }
        let next = read_variant(&row, existing.option_names.len());
        let title = import_variant_title(&next.option_values);
        if existing.variants.iter().any(|v| import_variant_title(&v.option_values) == title) {
            continue;
        }
        existing.variants.push(next);
    }
    products.retain(|p| p.option_names.is_empty() || p.variants.iter().all(|v| v.option_values.len() == p.option_names.len()));
    products
}

/// `descriptionFromHtml`: Shopify's HTML body as plain Lexical paragraphs.
fn description_from_html(html: Option<&str>) -> Value {
    let Some(html) = html else { return Value::Null };
    // JS `\s`.
    let ws = r"[\t\n\x0B\x0C\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}]";
    let br = regex::Regex::new(&format!(r"(?i)<br{ws}*/?>")).expect("br regex");
    let p = regex::Regex::new(r"(?i)</p>").expect("p regex");
    let tag = regex::Regex::new(r"<[^>]+>").expect("tag regex");
    let text = br.replace_all(html, "\n");
    let text = p.replace_all(&text, "\n\n");
    let text = tag.replace_all(&text, "");
    let text = text.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">");
    let text = js_trim(&text);
    if text.is_empty() {
        return Value::Null;
    }
    let split = regex::Regex::new(r"\n{2,}").expect("split regex");
    let children: Vec<Value> = split
        .split(text)
        .map(|paragraph| {
            json!({
                "type": "paragraph", "format": "", "indent": 0, "version": 1, "direction": "ltr",
                "children": [{ "type": "text", "text": paragraph, "format": 0, "style": "", "mode": "normal", "detail": 0, "version": 1 }],
            })
        })
        .collect();
    json!({ "root": { "type": "root", "format": "", "indent": 0, "version": 1, "direction": "ltr", "children": children } })
}

/// `importToWrite`.
fn import_to_write(p: &ImportProduct) -> Value {
    let options: Vec<Value> = p
        .option_names
        .iter()
        .enumerate()
        .map(|(i, name)| {
            let mut values: Vec<String> = Vec::new();
            for v in &p.variants {
                let value = v.option_values.get(i).cloned().unwrap_or_default();
                if !value.is_empty() && !values.contains(&value) {
                    values.push(value);
                }
            }
            json!({ "name": name, "values": values.iter().map(|v| json!({ "value": v })).collect::<Vec<_>>() })
        })
        .collect();
    let variants: Vec<Value> = p
        .variants
        .iter()
        .map(|v| {
            let mut o = json!({
                "optionValues": v.option_values, "sku": v.sku, "barcode": v.barcode, "pricePaise": v.price,
                "mrpPaise": v.mrp, "costPaise": v.cost, "taxable": v.taxable, "trackInventory": v.track,
                "weightGrams": v.grams, "onHand": v.on_hand,
            });
            if let Some(b) = v.requires_shipping {
                o["requiresShipping"] = json!(b);
            }
            o
        })
        .collect();
    json!({
        "title": p.title, "handle": p.handle, "description": description_from_html(p.description_html.as_deref()),
        "vendor": p.vendor, "productType": p.product_type, "tags": p.tags, "seoTitle": p.seo_title,
        "seoDescription": p.seo_description, "status": p.status, "inventoryReason": "correction",
        "options": options, "variants": variants,
    })
}

/// `products.import` (`importProducts` + `syncAutomaticCollections`): an existing handle is
/// updated in place, a new one created; a product the rules refuse is listed as failed.
pub async fn products_import(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::heavy::heavy(ctx, "import").await?;
    let input = parse_in(zprog!("in_products_import"), &i)?;
    let csv = s_at(&input, "csv").unwrap_or_default().to_string();
    let parsed = parse_product_csv(&csv);
    let handles: Vec<String> = parsed.iter().map(|p| p.handle.clone()).collect();
    let existing: Vec<(Uuid, String)> = if handles.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "id", "handle" from "product" where "product"."handle" = any($1)"#, &[&handles]).await?.iter().map(|r| (r.get(0), r.get(1))).collect()
    };
    let (mut created, mut updated, mut failed) = (0i64, 0i64, Vec::new());
    for p in &parsed {
        let write = import_to_write(p);
        let options = write.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
        let variants = write.get("variants").and_then(Value::as_array).cloned().unwrap_or_default();
        // `InvalidProduct` is thrown before any write, so TS lists it and goes on.
        let errors = super::kit_writes_e::write_errors(&write, &options, &variants)?;
        if !errors.is_empty() {
            failed.push(V::obj().set("handle", p.handle.clone()).set("message", errors.join("; ")).build());
            continue;
        }
        // The last row of a handle wins, as in a Map.
        let id = existing.iter().rev().find(|e| e.1 == p.handle).map(|e| e.0);
        // Anything else fails a statement, which leaves TS's transaction aborted: hand back.
        let written = super::kit_writes_e::write_product(ctx, id, &write, true).await;
        match written {
            Ok(_) if id.is_some() => updated += 1,
            Ok(_) => created += 1,
            Err(Out::Fallback(why)) => return Err(Out::Fallback(why)),
            Err(_) => return Err(back("a product write failed (TS's transaction aborts)")),
        }
    }
    let rules = super::collection_sync::load_rules(ctx).await?;
    super::collection_sync::sync(ctx, &rules).await?;
    let out = V::obj().set("created", created).set("updated", updated).set("failed", V::A(failed)).build();
    record_change(ctx, "products.import", &i, &out).await;
    Ok(out)
}
