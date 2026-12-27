//! Writes, group E (the product writer, pure database): products.save, duplicate,
//! updateVariant, removeVariants and setComponents. Images are out: a save that names any image,
//! a product (or any of its variants) that already has one, and a duplicate of a product with
//! photos hand back, since TS's gallery code owns those rows. Stock on bundles and their parts
//! routes through `adjust_stock_routed` (updateVariant on a part hands back), and the date fields
//! (sale window, pre-order ship date, launch), non-ASCII handles and option text, and a missing
//! product. `InvalidProduct` answers 400 with the joined messages, as `invalidToBadRequest` does;
//! bundle rule breaks answer 400 with `data.code`. Every success writes the activity row.
use super::kit_writes_a::{back, bad_request, parse_in, s_at, slugify};
use super::kit_writes_c::{adjust_stock, outbox, set_stock};
use super::kit_writes_d::{fill_missing_sale_cost, uid, uid_at};
use super::mo_values::js_trim;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use tokio_postgres::types::ToSql;
use uuid::Uuid;

type Param = Box<dyn ToSql + Sync + Send>;

fn params(v: &[Param]) -> Vec<&(dyn ToSql + Sync)> {
    v.iter().map(|b| b.as_ref() as &(dyn ToSql + Sync)).collect()
}

fn has(w: &Value, k: &str) -> bool {
    w.get(k).is_some()
}

/// JS `x || null` on an optional string.
fn or_null(w: &Value, k: &str) -> Option<String> {
    s_at(w, k).filter(|s| !s.is_empty()).map(String::from)
}

/// JS `x ?? null` on an optional string.
fn or_nullish(w: &Value, k: &str) -> Option<String> {
    s_at(w, k).map(String::from)
}

fn int_opt(w: &Value, k: &str) -> R<Option<i32>> {
    match w.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_i64().and_then(|n| i32::try_from(n).ok()).map(Some).ok_or_else(|| back(format!("input: {k}"))),
    }
}

fn bool_or(w: &Value, k: &str, d: bool) -> bool {
    w.get(k).and_then(Value::as_bool).unwrap_or(d)
}

fn strings(w: &Value, k: &str) -> Vec<String> {
    w.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// `dedupe`: trimmed, case-insensitive, first wins.
fn dedupe(values: &[String]) -> Vec<String> {
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for raw in values {
        let v = js_trim(raw).to_string();
        let k = v.to_lowercase();
        if k.is_empty() || seen.contains(&k) {
            continue;
        }
        seen.push(k);
        out.push(v);
    }
    out
}

/// `variantTitle`.
fn variant_title(values: &[String]) -> String {
    let parts: Vec<&str> = values.iter().map(|v| js_trim(v)).filter(|v| !v.is_empty()).collect();
    if parts.is_empty() {
        "Default".into()
    } else {
        parts.join(" / ")
    }
}

fn option_values(v: &Value) -> Vec<String> {
    strings(v, "optionValues")
}

fn invalid(errors: &[String]) -> super::Out {
    bad_request(errors.join(". "))
}

/// `variantErrors` + `preorderErrors`.
pub(super) fn write_errors(w: &Value, options: &[Value], variants: &[Value]) -> R<Vec<String>> {
    let mut errors = Vec::new();
    let names: Vec<String> = options.iter().map(|o| js_trim(s_at(o, "name").unwrap_or_default()).to_string()).collect();
    for n in &names {
        if !n.is_ascii() {
            return Err(back("non-ASCII option name (JS case rules)"));
        }
    }
    let mut lower: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    lower.sort();
    lower.dedup();
    if lower.len() != names.len() {
        errors.push("Option names must be unique".to_string());
    }
    for (i, o) in options.iter().enumerate() {
        let raw_name = s_at(o, "name").unwrap_or_default();
        let values: Vec<String> = o
            .get("values")
            .and_then(Value::as_array)
            .map(|a| a.iter().map(|v| js_trim(s_at(v, "value").unwrap_or_default()).to_string()).filter(|v| !v.is_empty()).collect())
            .unwrap_or_default();
        if values.iter().any(|v| !v.is_ascii()) {
            return Err(back("non-ASCII option value (JS case rules)"));
        }
        if names[i].is_empty() {
            errors.push(format!("Option {} needs a name", i + 1));
        }
        if values.is_empty() {
            errors.push(format!("Option \"{raw_name}\" needs at least one value"));
        }
        let mut lv: Vec<String> = values.iter().map(|v| v.to_lowercase()).collect();
        lv.sort();
        lv.dedup();
        if lv.len() != values.len() {
            errors.push(format!("Option \"{raw_name}\" has duplicate values"));
        }
    }
    let mut titles: Vec<String> = Vec::new();
    for v in variants {
        let ov = option_values(v);
        if ov.len() != options.len() {
            errors.push(format!("Variant \"{}\" does not match the options", variant_title(&ov)));
        }
        let t = variant_title(&ov);
        if titles.contains(&t) {
            errors.push(format!("Duplicate variant \"{t}\""));
        }
        titles.push(t);
    }
    if variants.is_empty() {
        errors.push("A product needs at least one variant".to_string());
    }
    if bool_or(w, "preorderEnabled", false) && s_at(w, "preorderPaymentMode") == Some("fixed") {
        let deposit = int_opt(w, "preorderDepositPaise")?;
        for v in variants {
            let price = int_opt(v, "pricePaise")?;
            match deposit {
                None => errors.push("A fixed deposit needs an amount".to_string()),
                Some(d) if price.is_some_and(|p| d >= p) => errors.push("The deposit must be less than the price".to_string()),
                _ => {}
            }
        }
    }
    Ok(errors)
}

/// `nextVariantPreorderOverride`: None leaves the column alone; Some(None) clears it.
fn next_override(current: Option<&Value>, v: &Value) -> Option<Option<Value>> {
    if !has(v, "preorderAllowed") && !has(v, "preorderLimit") {
        return None;
    }
    let mut next: Option<Map<String, Value>> = current.and_then(Value::as_object).cloned();
    if let Some(allowed) = v.get("preorderAllowed").and_then(Value::as_bool) {
        let mut rest = next.unwrap_or_default();
        rest.remove("enabled");
        if !allowed {
            rest.insert("enabled".into(), Value::Bool(false));
        }
        next = (!rest.is_empty()).then_some(rest);
    }
    if has(v, "preorderLimit") {
        let mut rest = next.unwrap_or_default();
        rest.remove("limit");
        if let Some(l) = v.get("preorderLimit").filter(|l| !l.is_null()) {
            rest.insert("limit".into(), l.clone());
        }
        next = (!rest.is_empty()).then_some(rest);
    }
    Some(next.map(Value::Object))
}

/// `variantRow` (images are out, so the main image is always none).
fn variant_cols(v: &Value, current: Option<&Value>) -> R<Vec<(&'static str, Param)>> {
    let mut c: Vec<(&'static str, Param)> = vec![
        ("title", Box::new(variant_title(&option_values(v)))),
        ("sku", Box::new(or_null(v, "sku"))),
        ("barcode", Box::new(or_null(v, "barcode"))),
        ("price_paise", Box::new(int_opt(v, "pricePaise")?)),
        ("mrp_paise", Box::new(int_opt(v, "mrpPaise")?)),
        ("cost_paise", Box::new(int_opt(v, "costPaise")?)),
        ("taxable", Box::new(bool_or(v, "taxable", true))),
        ("track_inventory", Box::new(bool_or(v, "trackInventory", true))),
        ("weight_grams", Box::new(int_opt(v, "weightGrams")?)),
    ];
    if let Some(b) = v.get("hiddenOnStore").and_then(Value::as_bool) {
        c.push(("hidden_on_store", Box::new(b)));
    }
    if let Some(b) = v.get("requiresShipping").and_then(Value::as_bool) {
        c.push(("requires_shipping", Box::new(b)));
    }
    if let Some(o) = next_override(current, v) {
        c.push(("preorder_override", Box::new(o)));
    }
    if has(v, "weightUnit") {
        c.push(("weight_unit", Box::new(or_nullish(v, "weightUnit"))));
    }
    c.push(("hs_code", Box::new(or_nullish(v, "hsCode"))));
    c.push(("country_of_origin", Box::new(or_nullish(v, "countryOfOrigin"))));
    c.push(("gst_rate_percent", Box::new(int_opt(v, "gstRatePercent")?)));
    c.push(("box_preset_id", Box::new(or_nullish(v, "boxPresetId"))));
    c.push(("package_length_cm", Box::new(int_opt(v, "packageLengthCm")?)));
    c.push(("package_width_cm", Box::new(int_opt(v, "packageWidthCm")?)));
    c.push(("package_height_cm", Box::new(int_opt(v, "packageHeightCm")?)));
    if let Some(b) = v.get("boxOwn").and_then(Value::as_bool) {
        c.push(("box_own", Box::new(b)));
    }
    // `variantRow`: the ordered list's first image wins, else the single `mediaId`.
    let media = match v.get("mediaIds").and_then(Value::as_array) {
        Some(list) => list.first().and_then(Value::as_str).map(str::to_string),
        None => s_at(v, "mediaId").filter(|s| !s.is_empty()).map(str::to_string),
    };
    c.push(("media_id", Box::new(media.map(|m| uid(&m)).transpose()?)));
    Ok(c)
}

/// `productRow`.
fn product_cols(w: &Value) -> R<Vec<(&'static str, Param)>> {
    for k in ["saleStartsAt", "saleEndsAt", "preorderShipDate", "launchAt"] {
        if w.get(k).is_some_and(|v| !v.is_null()) {
            return Err(back(format!("{k}: a date (TS's Date rules)")));
        }
    }
    let none_ts: Option<chrono::DateTime<chrono::Utc>> = None;
    let mut c: Vec<(&'static str, Param)> = vec![
        ("title", Box::new(s_at(w, "title").unwrap_or_default().to_string())),
        ("description", Box::new(w.get("description").filter(|d| !d.is_null()).cloned())),
        ("vendor", Box::new(or_null(w, "vendor"))),
        ("category_id", Box::new(or_null(w, "categoryId"))),
        ("product_type", Box::new(or_null(w, "productType"))),
        ("tags", Box::new(dedupe(&strings(w, "tags")))),
        ("seo_title", Box::new(or_null(w, "seoTitle"))),
        ("seo_description", Box::new(or_null(w, "seoDescription"))),
    ];
    if has(w, "seoKeywords") {
        if !w.get("seoKeywords").is_some_and(Value::is_array) {
            return Err(back("seoKeywords not a list (TS crashes)"));
        }
        c.push(("seo_keywords", Box::new(dedupe(&strings(w, "seoKeywords")))));
    }
    if has(w, "templateSuffix") {
        c.push(("template_suffix", Box::new(or_null(w, "templateSuffix"))));
    }
    c.push(("status", Box::new(s_at(w, "status").unwrap_or("draft").to_string())));
    c.push(("tax_included", Box::new(bool_or(w, "taxIncluded", true))));
    if has(w, "hsCode") {
        c.push(("hs_code", Box::new(or_null(w, "hsCode"))));
    }
    if has(w, "gstRatePercent") {
        c.push(("gst_rate_percent", Box::new(int_opt(w, "gstRatePercent")?)));
    }
    if let Some(b) = w.get("trackSerials").and_then(Value::as_bool) {
        c.push(("track_serials", Box::new(b)));
    }
    c.push(("featured", Box::new(bool_or(w, "featured", false))));
    c.push(("sale_starts_at", Box::new(none_ts)));
    c.push(("sale_ends_at", Box::new(none_ts)));
    c.push(("preorder_enabled", Box::new(bool_or(w, "preorderEnabled", false))));
    c.push(("preorder_ship_date", Box::new(none_ts)));
    c.push(("preorder_ships_in_days", Box::new(int_opt(w, "preorderShipsInDays")?)));
    c.push(("preorder_limit", Box::new(int_opt(w, "preorderLimit")?)));
    if has(w, "preorderNote") {
        c.push(("preorder_note", Box::new(or_null(w, "preorderNote"))));
    }
    c.push(("preorder_button_label", Box::new(or_null(w, "preorderButtonLabel").unwrap_or_else(|| "Pre-order".into()))));
    c.push(("preorder_payment_mode", Box::new(s_at(w, "preorderPaymentMode").unwrap_or("full").to_string())));
    c.push(("preorder_deposit_paise", Box::new(int_opt(w, "preorderDepositPaise")?)));
    c.push(("preorder_deposit_percent", Box::new(int_opt(w, "preorderDepositPercent")?)));
    c.push(("preorder_hide_until_launch", Box::new(bool_or(w, "preorderHideFromCollectionsUntilLaunch", false))));
    if has(w, "preorderCampaignId") {
        let id: Option<Uuid> = match s_at(w, "preorderCampaignId") {
            Some(s) => Some(uid(s)?),
            None => None,
        };
        c.push(("preorder_campaign_id", Box::new(id)));
    }
    if has(w, "preorderOwn") {
        let mut own: Vec<String> = Vec::new();
        for s in strings(w, "preorderOwn") {
            if !own.contains(&s) {
                own.push(s);
            }
        }
        c.push(("preorder_own", Box::new(own)));
    }
    c.push(("launch_at", Box::new(none_ts)));
    c.push(("updated_at", Box::new(super::kit_writes_a::now())));
    Ok(c)
}

/// `uniqueHandle`.
async fn unique_handle(ctx: &Ctx<'_>, base: &str, except: Option<&Uuid>) -> R<String> {
    let slug = slugify(base);
    let slug = if slug.is_empty() { "product".to_string() } else { slug };
    let like = format!("{slug}-%");
    let rows = query_c(ctx, r#"select "id", "handle" from "product" where "product"."handle" = $1 OR "product"."handle" LIKE $2"#, &[&slug, &like]).await?;
    let taken: Vec<String> = rows.iter().filter(|r| Some(&r.get::<_, Uuid>(0)) != except).map(|r| r.get(1)).collect();
    if !taken.contains(&slug) {
        return Ok(slug);
    }
    let mut n = 2;
    loop {
        let c = format!("{slug}-{n}");
        if !taken.contains(&c) {
            return Ok(c);
        }
        n += 1;
    }
}

/// `[...new Set(ids)]`: exact ids, first occurrence wins.
fn unique_ids(ids: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids {
        if !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

/// `variantMediaIds` + `mediaInStore` + `withKnownMedia`: variant images that are not this
/// store's media are dropped; with an ordered `mediaIds` list the main image is its first known id.
async fn with_known_media(ctx: &Ctx<'_>, variants: &[Value]) -> R<Vec<Value>> {
    let mut named: Vec<Uuid> = Vec::new();
    for v in variants {
        for id in s_at(v, "mediaId").filter(|s| !s.is_empty()).into_iter().map(str::to_string).chain(strings(v, "mediaIds")) {
            // A non-uuid id can match no media row: TS's lookup finds nothing for it.
            if let Ok(u) = Uuid::parse_str(&id) {
                named.push(u);
            }
        }
    }
    let known: Vec<String> = if named.is_empty() {
        Vec::new()
    } else {
        query_c(ctx, r#"select "id" from "media" where "media"."id" = any($1)"#, &[&named]).await?.iter().map(|r| r.get::<_, Uuid>(0).to_string()).collect()
    };
    Ok(variants
        .iter()
        .map(|v| {
            let mut v = v.clone();
            if v.get("mediaIds").is_some_and(|m| !m.is_null()) {
                let list = unique_ids(strings(&v, "mediaIds").into_iter().filter(|id| known.contains(id)));
                v["mediaId"] = list.first().map_or(Value::Null, |f| Value::String(f.clone()));
                v["mediaIds"] = json!(list);
            } else if let Some(m) = s_at(&v, "mediaId").filter(|m| !m.is_empty()) {
                if !known.iter().any(|k| k == m) {
                    v["mediaId"] = Value::Null;
                }
            }
            v
        })
        .collect())
}

/// `loadVariantMedia`: each variant's image ids in order; no list rows reads as its `media_id`.
async fn load_variant_media(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<HashMap<Uuid, Vec<Uuid>>> {
    let mut out: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    if ids.is_empty() {
        return Ok(out);
    }
    for r in query_c(ctx, r#"select "variant_id", "media_id" from "variant_media" where "variant_media"."variant_id" = any($1) order by "variant_media"."variant_id" asc, "variant_media"."position" asc"#, &[&ids]).await? {
        out.entry(r.get(0)).or_default().push(r.get(1));
    }
    for r in query_c(ctx, r#"select "id", "media_id" from "variant" where "variant"."id" = any($1)"#, &[&ids]).await? {
        let id: Uuid = r.get(0);
        let single: Option<Uuid> = r.get(1);
        out.entry(id).or_insert_with(|| single.into_iter().collect());
    }
    Ok(out)
}

/// `nextVariantMedia`: `mediaIds` wins; a single `mediaId` goes first and keeps the rest.
fn next_variant_media(v: &Value, current: &[Uuid]) -> R<Vec<Uuid>> {
    let mut list: Vec<Uuid> = Vec::new();
    let mut push = |u: Uuid| {
        if !list.contains(&u) {
            list.push(u);
        }
    };
    if v.get("mediaIds").is_some_and(|m| !m.is_null()) {
        for id in strings(v, "mediaIds") {
            push(uid(&id)?);
        }
        return Ok(list);
    }
    let Some(first) = s_at(v, "mediaId").filter(|s| !s.is_empty()) else { return Ok(list) };
    push(uid(first)?);
    for c in current {
        push(*c);
    }
    Ok(list)
}

/// `writeVariantMedia` with `current` given (the column was written from the same list).
async fn write_variant_media(ctx: &Ctx<'_>, variant: &Uuid, list: &[Uuid], current: &[Uuid]) -> R<()> {
    if list == current {
        return Ok(());
    }
    let store = ctx.scope.member.store_id;
    exec_c(ctx, r#"delete from "variant_media" where "variant_media"."variant_id" = $1"#, &[variant]).await?;
    for (pos, m) in list.iter().enumerate() {
        let pos = pos as i32;
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        exec_c(ctx, &format!(r#"insert into "variant_media" ("id", "store_id", "variant_id", "media_id", "position") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#), &[&store, variant, m, &pos]).await?;
    }
    exec_c(ctx, r#"update "variant" set "media_id" = $1 where "variant"."id" = $2"#, &[&list.first().copied(), variant]).await?;
    Ok(())
}

/// `syncOptions`: per option index, lowercase value → value id.
async fn sync_options(ctx: &Ctx<'_>, product: &Uuid, options: &[Value]) -> R<Vec<HashMap<String, Uuid>>> {
    let store = ctx.scope.member.store_id;
    let ex_opts: Vec<(Uuid, String)> = query_c(ctx, r#"select "id", "name" from "product_option" where "product_option"."product_id" = $1"#, &[product])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let opt_ids: Vec<Uuid> = ex_opts.iter().map(|o| o.0).collect();
    let ex_vals: Vec<(Uuid, Uuid, String)> = if opt_ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "id", "option_id", "value" from "product_option_value" where "product_option_value"."option_id" = any($1)"#, &[&opt_ids])
            .await?
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2)))
            .collect()
    };
    let mut keep_o: Vec<Uuid> = Vec::new();
    let mut keep_v: Vec<Uuid> = Vec::new();
    let mut lookups = Vec::new();
    for (pos, o) in options.iter().enumerate() {
        let name = js_trim(s_at(o, "name").unwrap_or_default()).to_string();
        let oid_raw = s_at(o, "id");
        let m = ex_opts
            .iter()
            .find(|e| oid_raw == Some(e.0.to_string().as_str()) && !keep_o.contains(&e.0))
            .or_else(|| ex_opts.iter().find(|e| e.1.to_lowercase() == name.to_lowercase() && !keep_o.contains(&e.0)))
            .map(|e| e.0);
        let p = pos as i32;
        let option_id: Uuid = match m {
            Some(id) => {
                exec_c(ctx, r#"update "product_option" set "name" = $1, "position" = $2 where "product_option"."id" = $3"#, &[&name, &p, &id]).await?;
                id
            }
            None => query_one_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "product_option" ("id", "store_id", "product_id", "name", "position") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning "id""#),
                &[&store, product, &name, &p],
            )
            .await?
            .get(0),
        };
        keep_o.push(option_id);
        let mut lookup = HashMap::new();
        let vals = o.get("values").and_then(Value::as_array).cloned().unwrap_or_default();
        for (vpos, v) in vals.iter().enumerate() {
            let value = js_trim(s_at(v, "value").unwrap_or_default()).to_string();
            let vid_raw = s_at(v, "id");
            let vm = ex_vals
                .iter()
                .find(|e| vid_raw == Some(e.0.to_string().as_str()) && !keep_v.contains(&e.0))
                .or_else(|| ex_vals.iter().find(|e| e.1 == option_id && e.2.to_lowercase() == value.to_lowercase() && !keep_v.contains(&e.0)))
                .map(|e| e.0);
            let vp = vpos as i32;
            let value_id: Uuid = match vm {
                Some(id) => {
                    exec_c(ctx, r#"update "product_option_value" set "value" = $1, "position" = $2, "option_id" = $3 where "product_option_value"."id" = $4"#, &[&value, &vp, &option_id, &id]).await?;
                    id
                }
                None => query_one_c(
                    ctx,
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    &format!(r#"insert into "product_option_value" ("id", "store_id", "option_id", "value", "position") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning "id""#),
                    &[&store, &option_id, &value, &vp],
                )
                .await?
                .get(0),
            };
            keep_v.push(value_id);
            lookup.insert(value.to_lowercase(), value_id);
        }
        lookups.push(lookup);
    }
    Ok(lookups)
}

/// `removeVariants`: archive what an order, cart or stock document points at, delete the rest.
async fn remove_variants(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let referenced: Vec<Uuid> = query_c(
        ctx,
        r#"select "variant_id" from "order_line" where "order_line"."variant_id" = any($1)
           union select "variant_id" from "cart_line" where "cart_line"."variant_id" = any($1)
           union select "variant_id" from "purchase_order_line" where "purchase_order_line"."variant_id" = any($1)
           union select "variant_id" from "transfer_line" where "transfer_line"."variant_id" = any($1)"#,
        &[&ids],
    )
    .await?
    .iter()
    .filter_map(|r| r.get::<_, Option<Uuid>>(0))
    .collect();
    let archive: Vec<Uuid> = ids.iter().filter(|i| referenced.contains(i)).copied().collect();
    let del: Vec<Uuid> = ids.iter().filter(|i| !referenced.contains(i)).copied().collect();
    if !archive.is_empty() {
        exec_c(ctx, r#"update "variant" set "archived_at" = $1 where "variant"."id" = any($2)"#, &[&super::kit_writes_a::now(), &archive]).await?;
        exec_c(ctx, r#"delete from "variant_option_value" where "variant_option_value"."variant_id" = any($1)"#, &[&archive]).await?;
    }
    if !del.is_empty() {
        exec_c(ctx, "delete from back_in_stock_signup where variant_id = any($1)", &[&del]).await?;
        exec_c(ctx, r#"delete from "variant_option_value" where "variant_option_value"."variant_id" = any($1)"#, &[&del]).await?;
        exec_c(ctx, r#"delete from "inventory_adjustment" where "inventory_adjustment"."variant_id" = any($1)"#, &[&del]).await?;
        exec_c(ctx, r#"delete from "inventory_level" where "inventory_level"."variant_id" = any($1)"#, &[&del]).await?;
        exec_c(ctx, r#"delete from "variant" where "variant"."id" = any($1)"#, &[&del]).await?;
    }
    Ok(())
}

/// `pruneOptionValues`: values and options no live variant uses any more.
async fn prune_option_values(ctx: &Ctx<'_>, product: &Uuid) -> R<()> {
    let options: Vec<Uuid> = query_c(ctx, r#"select "id" from "product_option" where "product_option"."product_id" = $1"#, &[product]).await?.iter().map(|r| r.get(0)).collect();
    if options.is_empty() {
        return Ok(());
    }
    let values: Vec<(Uuid, Uuid)> = query_c(ctx, r#"select "id", "option_id" from "product_option_value" where "product_option_value"."option_id" = any($1)"#, &[&options])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let used: Vec<Uuid> = query_c(
        ctx,
        r#"select "variant_option_value"."option_value_id" from "variant_option_value" inner join "variant" on "variant"."id" = "variant_option_value"."variant_id" where ("variant"."product_id" = $1 and "variant"."archived_at" is null)"#,
        &[product],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    let orphans: Vec<Uuid> = values.iter().filter(|v| !used.contains(&v.0)).map(|v| v.0).collect();
    if !orphans.is_empty() {
        exec_c(ctx, r#"delete from "variant_option_value" where "variant_option_value"."option_value_id" = any($1)"#, &[&orphans]).await?;
        exec_c(ctx, r#"delete from "product_option_value" where "product_option_value"."id" = any($1)"#, &[&orphans]).await?;
    }
    let live: Vec<Uuid> = values.iter().filter(|v| used.contains(&v.0)).map(|v| v.1).collect();
    let orphan_opts: Vec<Uuid> = options.into_iter().filter(|o| !live.contains(o)).collect();
    if !orphan_opts.is_empty() {
        exec_c(ctx, r#"delete from "product_option" where "product_option"."id" = any($1)"#, &[&orphan_opts]).await?;
    }
    Ok(())
}

async fn default_location(ctx: &Ctx<'_>) -> R<Uuid> {
    let row = query_one_c(ctx, "select ensure_default_location($1)::text", &[&ctx.scope.member.store_id]).await?;
    let s: Option<String> = row.get(0);
    s.and_then(|s| s.parse().ok()).ok_or_else(|| back("no default location"))
}

/// `link`: the variant's option values.
async fn link(ctx: &Ctx<'_>, variant: &Uuid, v: &Value, lookups: &[HashMap<String, Uuid>]) -> R<()> {
    exec_c(ctx, r#"delete from "variant_option_value" where "variant_option_value"."variant_id" = $1"#, &[variant]).await?;
    let mut ids = Vec::new();
    for (i, value) in option_values(v).iter().enumerate() {
        let t = js_trim(value);
        if !t.is_ascii() {
            return Err(back("non-ASCII option value (JS case rules)"));
        }
        match lookups.get(i).and_then(|l| l.get(&t.to_lowercase())) {
            Some(id) => ids.push(*id),
            None => return Err(invalid(&[format!("Unknown value \"{value}\"")])),
        }
    }
    for id in ids {
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "variant_option_value" ("id", "store_id", "variant_id", "option_value_id") values ({NEW_ID_SQL}, $1, $2, $3)"#),
            &[&ctx.scope.member.store_id, variant, &id],
        )
        .await?;
    }
    Ok(())
}

/// `setOptionsAndVariants`.
async fn set_options_and_variants(ctx: &Ctx<'_>, product: &Uuid, options: &[Value], variants: &[Value], reason: &str) -> R<()> {
    let store = ctx.scope.member.store_id;
    let lookups = sync_options(ctx, product, options).await?;
    let existing: Vec<(Uuid, String, bool, Option<Value>)> = query_c(
        ctx,
        r#"select "id", "title", "archived_at" is not null, "preorder_override" from "variant" where "variant"."product_id" = $1"#,
        &[product],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3)))
    .collect();
    // `diffVariants`: by id, else by title (the last row of a title wins, as in a Map).
    let mut by_title: HashMap<String, usize> = HashMap::new();
    for (n, e) in existing.iter().enumerate() {
        by_title.insert(e.1.clone(), n);
    }
    let mut seen: Vec<Uuid> = Vec::new();
    let mut matched: Vec<Option<usize>> = Vec::new();
    for v in variants {
        let title = variant_title(&option_values(v));
        let by_id = s_at(v, "id").filter(|s| !s.is_empty()).and_then(|s| existing.iter().position(|e| e.0.to_string() == s));
        let m = by_id.or_else(|| by_title.get(&title).copied().filter(|n| !seen.contains(&existing[*n].0)));
        if let Some(n) = m {
            seen.push(existing[n].0);
        }
        matched.push(m);
    }
    let remove: Vec<Uuid> = existing.iter().filter(|e| !seen.contains(&e.0) && !e.2).map(|e| e.0).collect();
    let location = default_location(ctx).await?;
    // Each variant's current image list, so a write that sends only `mediaId` keeps the rest.
    let images = load_variant_media(ctx, &existing.iter().map(|e| e.0).collect::<Vec<_>>()).await?;
    let mut position: i32 = 0;
    let mut costed: Vec<Uuid> = Vec::new();
    for (v, m) in variants.iter().zip(matched.iter()) {
        if let Some(n) = m {
            let (id, _, _, stored) = &existing[*n];
            let mut cols = variant_cols(v, stored.as_ref())?;
            cols.push(("position", Box::new(position)));
            cols.push(("archived_at", Box::new(None::<chrono::DateTime<chrono::Utc>>)));
            position += 1;
            let sets: Vec<String> = cols.iter().enumerate().map(|(k, (c, _))| format!(r#""{c}" = ${}"#, k + 1)).collect();
            let last = cols.len() + 1;
            let mut p: Vec<Param> = cols.into_iter().map(|(_, v)| v).collect();
            p.push(Box::new(*id));
            // rust-api-ok: fixed column names from variant_cols; values are bound
            exec_c(ctx, &format!(r#"update "variant" set {} where "variant"."id" = ${last}"#, sets.join(", ")), &params(&p)).await?;
            link(ctx, id, v, &lookups).await?;
            if v.get("costPaise").is_some_and(|c| !c.is_null()) {
                costed.push(*id);
            }
            let current = images.get(id).cloned().unwrap_or_default();
            write_variant_media(ctx, id, &next_variant_media(v, &current)?, &current).await?;
            if has(v, "stockDelta") {
                let d = v.get("stockDelta").and_then(Value::as_i64).unwrap_or(0);
                // A bundle has no count of its own: a change to the number it mirrors moves nothing.
                if d != 0 && super::kit_writes_orders4::bundle_of(ctx, *id).await?.is_none() {
                    adjust_stock(ctx, id, &location, d, reason, None).await?;
                }
            } else if let Some(on) = v.get("onHand").and_then(Value::as_i64) {
                set_stock(ctx, id, &location, on, reason, None).await?;
            }
            continue;
        }
        let mut cols = variant_cols(v, None)?;
        cols.push(("position", Box::new(position)));
        position += 1;
        cols.push(("store_id", Box::new(store)));
        cols.push(("product_id", Box::new(*product)));
        let names: Vec<String> = cols.iter().map(|(c, _)| format!(r#""{c}""#)).collect();
        let marks: Vec<String> = (1..=cols.len()).map(|k| format!("${k}")).collect();
        let p: Vec<Param> = cols.into_iter().map(|(_, v)| v).collect();
        let id: Uuid = query_one_c(
            ctx,
            // rust-api-ok: fixed column names from variant_cols; NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "variant" ("id", {}) values ({NEW_ID_SQL}, {}) returning "id""#, names.join(", "), marks.join(", ")),
            &params(&p),
        )
        .await?
        .get(0);
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "inventory_level" ("id", "store_id", "variant_id", "on_hand") values ({NEW_ID_SQL}, $1, $2, 0)"#),
            &[&store, &id],
        )
        .await?;
        link(ctx, &id, v, &lookups).await?;
        write_variant_media(ctx, &id, &next_variant_media(v, &[])?, &[]).await?;
        if let Some(on) = v.get("onHand").and_then(Value::as_i64).filter(|n| *n != 0) {
            set_stock(ctx, &id, &location, on, "received", None).await?;
        }
    }
    if !costed.is_empty() {
        fill_missing_sale_cost(ctx, &costed, None).await?;
    }
    remove_variants(ctx, &remove).await?;
    prune_option_values(ctx, product).await
}

/// `setProductMedia`: the gallery in the given order (usable files only), then
/// `pruneVariantMedia`: variant images no longer in it go and each main image is re-pointed.
async fn set_product_media(ctx: &Ctx<'_>, product: &Uuid, media_ids: &[String]) -> R<()> {
    let store = ctx.scope.member.store_id;
    let unique = unique_ids(media_ids.iter().cloned());
    let parsed: Vec<Uuid> = unique.iter().filter_map(|m| Uuid::parse_str(m).ok()).collect();
    let valid: Vec<Uuid> = if parsed.is_empty() {
        Vec::new()
    } else {
        query_c(ctx, r#"select "id" from "media" where ("media"."id" = any($1) and "media"."status" in ('processing', 'ready'))"#, &[&parsed]).await?.iter().map(|r| r.get(0)).collect()
    };
    let ordered: Vec<Uuid> = parsed.into_iter().filter(|u| valid.contains(u)).collect();
    exec_c(ctx, r#"delete from "product_media" where "product_media"."product_id" = $1"#, &[product]).await?;
    for (pos, m) in ordered.iter().enumerate() {
        let pos = pos as i32;
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        exec_c(ctx, &format!(r#"insert into "product_media" ("id", "store_id", "product_id", "media_id", "position") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#), &[&store, product, m, &pos]).await?;
    }
    let ids: Vec<Uuid> = query_c(ctx, r#"select "id" from "variant" where "variant"."product_id" = $1"#, &[product]).await?.iter().map(|r| r.get(0)).collect();
    if ids.is_empty() {
        return Ok(());
    }
    if ordered.is_empty() {
        exec_c(ctx, r#"delete from "variant_media" where "variant_media"."variant_id" = any($1)"#, &[&ids]).await?;
    } else {
        exec_c(ctx, r#"delete from "variant_media" where ("variant_media"."variant_id" = any($1) and not ("variant_media"."media_id" = any($2)))"#, &[&ids, &ordered]).await?;
    }
    exec_c(
        ctx,
        r#"update "variant" set "media_id" = (select "variant_media"."media_id" from "variant_media" where "variant_media"."variant_id" = "variant"."id" order by "variant_media"."position" limit 1) where "variant"."id" = any($1)"#,
        &[&ids],
    )
    .await?;
    Ok(())
}

fn goes_live(before: Option<&str>, after: &str) -> bool {
    after == "active" && matches!(before, None | Some("draft"))
}

/// `createProduct` / `updateProduct`: answers the product id. `imported` is `{ imported: true }`
/// (the CSV import): no product created / updated / published events.
pub(super) async fn write_product(ctx: &Ctx<'_>, id: Option<Uuid>, w: &Value, imported: bool) -> R<Uuid> {
    let options = w.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    let variants = w.get("variants").and_then(Value::as_array).cloned().unwrap_or_default();
    let errors = write_errors(w, &options, &variants)?;
    if !errors.is_empty() {
        return Err(invalid(&errors));
    }
    let mut w = w.clone();
    if let Some(c) = s_at(&w, "preorderCampaignId").filter(|s| !s.is_empty()) {
        let cid = uid(c)?;
        if query_opt_c(ctx, r#"select "id" from "preorder_campaign" where "preorder_campaign"."id" = $1"#, &[&cid]).await?.is_none() {
            w["preorderCampaignId"] = Value::Null;
        }
    }
    // A variant image must be this store's media; a foreign or stale id is dropped.
    let variants = with_known_media(ctx, &variants).await?;
    let reason = s_at(&w, "inventoryReason").unwrap_or("correction").to_string();
    let status = s_at(&w, "status").unwrap_or("draft").to_string();
    let store = ctx.scope.member.store_id;
    let (pid, before, created) = match id {
        None => {
            let base = s_at(&w, "handle").or_else(|| s_at(&w, "title")).unwrap_or_default().to_string();
            let handle = unique_handle(ctx, &base, None).await?;
            let mut cols = product_cols(&w)?;
            cols.push(("store_id", Box::new(store)));
            cols.push(("handle", Box::new(handle)));
            let names: Vec<String> = cols.iter().map(|(c, _)| format!(r#""{c}""#)).collect();
            let marks: Vec<String> = (1..=cols.len()).map(|k| format!("${k}")).collect();
            let p: Vec<Param> = cols.into_iter().map(|(_, v)| v).collect();
            let pid: Uuid = query_one_c(
                ctx,
                // rust-api-ok: fixed column names from product_cols; NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "product" ("id", {}) values ({NEW_ID_SQL}, {}) returning "id""#, names.join(", "), marks.join(", ")),
                &params(&p),
            )
            .await?
            .get(0);
            (pid, None, true)
        }
        Some(pid) => {
            let ex = query_opt_c(ctx, r#"select "handle", "status" from "product" where "product"."id" = $1"#, &[&pid])
                .await?
                .ok_or_else(|| back("product missing (TS answers NOT_FOUND)"))?;
            let (old_handle, old_status): (String, String) = (ex.get(0), ex.get(1));
            let handle = match s_at(&w, "handle").filter(|h| !h.is_empty()) {
                Some(h) => Some(unique_handle(ctx, h, Some(&pid)).await?),
                None => None,
            };
            let plan = super::handle_change::plan_kind(ctx, "product", "/products/", &old_handle, handle.as_deref().unwrap_or("")).await?;
            let mut cols = product_cols(&w)?;
            if let Some(h) = handle {
                cols.push(("handle", Box::new(h)));
            }
            let sets: Vec<String> = cols.iter().enumerate().map(|(k, (c, _))| format!(r#""{c}" = ${}"#, k + 1)).collect();
            let last = cols.len() + 1;
            let mut p: Vec<Param> = cols.into_iter().map(|(_, v)| v).collect();
            p.push(Box::new(pid));
            // rust-api-ok: fixed column names from product_cols; values are bound
            exec_c(ctx, &format!(r#"update "product" set {} where "product"."id" = ${last}"#, sets.join(", ")), &params(&p)).await?;
            if let Some(plan) = &plan {
                super::handle_change::apply(ctx, plan).await?;
            }
            (pid, Some(old_status), false)
        }
    };
    set_options_and_variants(ctx, &pid, &options, &variants, &reason).await?;
    if w.get("mediaIds").is_some_and(|m| !m.is_null()) {
        set_product_media(ctx, &pid, &strings(&w, "mediaIds")).await?;
    }
    let p = pid.to_string();
    outbox(ctx, "catalog.products_changed", json!({ "productIds": [p] })).await?;
    if !imported {
        outbox(ctx, if created { "product.created" } else { "product.updated" }, json!({ "productId": p })).await?;
    }
    if !imported && goes_live(before.as_deref(), &status) {
        outbox(ctx, "product.published", json!({ "productId": p })).await?;
    }
    Ok(pid)
}

async fn sync_collections(ctx: &Ctx<'_>) -> R<()> {
    let rules = super::collection_sync::load_rules(ctx).await?;
    super::collection_sync::sync(ctx, &rules).await
}

/// `products.save`: create or update; answers the product as `products.get` reads it.
pub async fn products_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_save"), &i)?;
    if bool_or(&input, "preorderEnabled", false) {
        let mode = s_at(&input, "preorderPaymentMode");
        let truthy = |k: &str| input.get(k).and_then(Value::as_i64).is_some_and(|n| n != 0);
        if (mode == Some("fixed") && !truthy("preorderDepositPaise")) || (mode == Some("percentage") && !truthy("preorderDepositPercent")) {
            return Err(back("input: deposit refused (Zod's superRefine, TS answers)"));
        }
    }
    let id = match s_at(&input, "id") {
        Some(_) => Some(uid_at(&input, "id")?),
        None => None,
    };
    let pid = write_product(ctx, id, &input, false).await?;
    sync_collections(ctx).await?;
    let out = super::products::get(ctx, In::new(json!({ "id": pid.to_string() }))).await?;
    record_change(ctx, "products.save", &i, &out).await;
    Ok(out)
}

/// `products.duplicate`: a draft copy without images (a product with photos hands back).
pub async fn products_duplicate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_duplicate"), &i)?;
    let id = uid_at(&input, "id")?;
    let photos = bool_or(&input, "photos", true);
    let stock = bool_or(&input, "stock", false);
    let src = query_opt_c(
        ctx,
        r#"select "title", "description", "vendor", "category_id", "product_type", "tags", "seo_title", "seo_description", "seo_keywords", "track_serials" from "product" where "product"."id" = $1"#,
        &[&id],
    )
    .await?
    .ok_or_else(|| back("product missing (TS throws)"))?;
    let variants = query_c(
        ctx,
        r#"select "id", "price_paise", "mrp_paise", "cost_paise", "taxable", "track_inventory", "requires_shipping", "weight_grams", "box_preset_id", "package_length_cm", "package_width_cm", "package_height_cm", "box_own", "media_id" from "variant" where ("variant"."product_id" = $1 and "variant"."archived_at" is null) order by "variant"."position" asc"#,
        &[&id],
    )
    .await?;
    if photos {
        let has_photos = query_opt_c(ctx, r#"select 1 from "product_media" where "product_media"."product_id" = $1 limit 1"#, &[&id]).await?.is_some();
        if has_photos || variants.iter().any(|v| v.get::<_, Option<Uuid>>(13).is_some()) {
            return Err(back("duplicate with photos (TS copies the images)"));
        }
    }
    let vids: Vec<Uuid> = variants.iter().map(|v| v.get(0)).collect();
    let levels: Vec<(Uuid, i64)> = if vids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "variant_id", sum("on_hand")::int from "inventory_level" where ("inventory_level"."fulfils_online" = true and "inventory_level"."variant_id" = any($1)) group by "inventory_level"."variant_id""#,
            &[&vids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), i64::from(r.get::<_, Option<i32>>(1).unwrap_or(0))))
        .collect()
    };
    let opts: Vec<(Uuid, String)> = query_c(ctx, r#"select "id", "name" from "product_option" where "product_option"."product_id" = $1 order by "product_option"."position" asc"#, &[&id])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let oids: Vec<Uuid> = opts.iter().map(|o| o.0).collect();
    let values: Vec<(Uuid, Uuid, String)> = if oids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "id", "option_id", "value" from "product_option_value" where "product_option_value"."option_id" = any($1) order by "product_option_value"."position" asc"#, &[&oids])
            .await?
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2)))
            .collect()
    };
    let links: Vec<(Uuid, Uuid)> = if vids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "variant_id", "option_value_id" from "variant_option_value" where "variant_option_value"."variant_id" = any($1)"#, &[&vids])
            .await?
            .iter()
            .map(|r| (r.get(0), r.get(1)))
            .collect()
    };
    let options: Vec<Value> = opts
        .iter()
        .map(|o| json!({ "name": o.1, "values": values.iter().filter(|v| v.1 == o.0).map(|v| json!({ "value": v.2 })).collect::<Vec<_>>() }))
        .collect();
    let values_for = |vid: &Uuid| -> Vec<Value> {
        opts.iter()
            .map(|o| {
                let v = links
                    .iter()
                    .filter(|l| l.0 == *vid)
                    .filter_map(|l| values.iter().find(|v| v.0 == l.1))
                    .find(|v| v.1 == o.0)
                    .map_or(String::new(), |v| v.2.clone());
                Value::String(v)
            })
            .collect()
    };
    let iv = |r: &tokio_postgres::Row, k: usize| -> Value { r.get::<_, Option<i32>>(k).map_or(Value::Null, |n| json!(n)) };
    let vs: Vec<Value> = variants
        .iter()
        .map(|r| {
            let vid: Uuid = r.get(0);
            let on = if stock { levels.iter().find(|l| l.0 == vid).map_or(0, |l| l.1).max(0) } else { 0 };
            json!({
                "optionValues": values_for(&vid),
                "sku": null,
                "barcode": null,
                "pricePaise": iv(r, 1),
                "mrpPaise": iv(r, 2),
                "costPaise": iv(r, 3),
                "taxable": r.get::<_, bool>(4),
                "trackInventory": r.get::<_, bool>(5),
                "requiresShipping": r.get::<_, bool>(6),
                "weightGrams": iv(r, 7),
                "boxPresetId": r.get::<_, Option<String>>(8),
                "packageLengthCm": iv(r, 9),
                "packageWidthCm": iv(r, 10),
                "packageHeightCm": iv(r, 11),
                "boxOwn": r.get::<_, Option<bool>>(12).unwrap_or(false),
                "onHand": on,
            })
        })
        .collect();
    let title = format!("{} copy", src.get::<_, String>(0));
    let handle = unique_handle(ctx, &title, None).await?;
    let w = json!({
        "title": title,
        "handle": handle,
        "description": src.get::<_, Option<Value>>(1),
        "vendor": src.get::<_, Option<String>>(2),
        "categoryId": src.get::<_, Option<String>>(3),
        "productType": src.get::<_, Option<String>>(4),
        "tags": src.get::<_, Vec<String>>(5),
        "seoTitle": src.get::<_, Option<String>>(6),
        "seoDescription": src.get::<_, Option<String>>(7),
        "seoKeywords": src.get::<_, Vec<String>>(8),
        "status": "draft",
        "trackSerials": src.get::<_, bool>(9),
        "inventoryReason": "correction",
        "options": options,
        "variants": vs,
    });
    let pid = write_product(ctx, None, &w, false).await?;
    let out = V::obj().set("id", pid.to_string()).build();
    record_change(ctx, "products.duplicate", &i, &out).await;
    Ok(out)
}

/// `products.updateVariant`: price, SKU, visibility, shipping and the online stock count.
pub async fn products_update_variant(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_update_variant"), &i)?;
    let id = uid_at(&input, "id")?;
    let mut cols: Vec<(&'static str, Param)> = Vec::new();
    if has(&input, "pricePaise") {
        cols.push(("price_paise", Box::new(int_opt(&input, "pricePaise")?)));
    }
    if has(&input, "mrpPaise") {
        cols.push(("mrp_paise", Box::new(int_opt(&input, "mrpPaise")?)));
    }
    if has(&input, "sku") {
        cols.push(("sku", Box::new(or_nullish(&input, "sku"))));
    }
    if let Some(b) = input.get("hiddenOnStore").and_then(Value::as_bool) {
        cols.push(("hidden_on_store", Box::new(b)));
    }
    if let Some(b) = input.get("requiresShipping").and_then(Value::as_bool) {
        cols.push(("requires_shipping", Box::new(b)));
    }
    let patched = !cols.is_empty();
    if patched {
        let sets: Vec<String> = cols.iter().enumerate().map(|(k, (c, _))| format!(r#""{c}" = ${}"#, k + 1)).collect();
        let last = cols.len() + 1;
        let mut p: Vec<Param> = cols.into_iter().map(|(_, v)| v).collect();
        p.push(Box::new(id));
        // rust-api-ok: fixed column names; values are bound
        exec_c(ctx, &format!(r#"update "variant" set {} where "variant"."id" = ${last}"#, sets.join(", ")), &params(&p)).await?;
    }
    // A bundle has no count of its own (made from other items, 0290): onHand moves nothing.
    let bundle = super::kit_writes_orders4::bundle_of(ctx, id).await?.is_some();
    if let Some(on) = input.get("onHand").and_then(Value::as_i64).filter(|_| !bundle) {
        // A part of a bundle: TS watches crossings over the whole family (bundles made from it).
        if query_opt_c(ctx, r#"select 1 from "variant_component" where "variant_component"."component_variant_id" = $1 limit 1"#, &[&id]).await?.is_some() {
            return Err(back("stock of a bundle's part (TS watches the bundles' crossings)"));
        }
        let current = query_opt_c(
            ctx,
            r#"select sum("on_hand")::int from "inventory_level" where ("inventory_level"."fulfils_online" = true and "inventory_level"."variant_id" = $1) group by "inventory_level"."variant_id""#,
            &[&id],
        )
        .await?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .map_or(0, i64::from);
        let delta = on - current;
        if delta != 0 {
            let before = super::kit_writes_c::sellable(ctx, &id).await?;
            let d = i32::try_from(delta).map_err(|_| back("stock outside int"))?;
            exec_c(
                ctx,
                r#"update "inventory_level" set "on_hand" = greatest(least(0, "inventory_level"."on_hand"), "inventory_level"."on_hand" + $1) where ("inventory_level"."variant_id" = $2 and "inventory_level"."id" = (
    select il.id from inventory_level il join location l on l.id = il.location_id
    where il.variant_id = $2 and il.fulfils_online
    order by l.is_default desc, l.priority, l.id limit 1))"#,
                &[&d, &id],
            )
            .await?;
            if let Some((_, was)) = before {
                if let Some((product, now)) = super::kit_writes_c::sellable(ctx, &id).await? {
                    let threshold = query_opt_c(ctx, r#"select "low_stock_threshold" from "store" where "store"."id" = $1 limit 1"#, &[&ctx.scope.member.store_id])
                        .await?
                        .and_then(|r| r.get::<_, Option<i32>>(0))
                        .map_or(5, i64::from);
                    let kind = if was > 0 && now <= 0 {
                        Some("inventory.out")
                    } else if was > threshold && now <= threshold && now > 0 {
                        Some("inventory.low")
                    } else {
                        None
                    };
                    if let Some(k) = kind {
                        outbox(ctx, k, json!({ "productId": product, "variantId": id.to_string() })).await?;
                    }
                }
            }
        }
    }
    let cols = returning_list(ctx, "variant").await?;
    // rust-api-ok: column list from the table's own columns
    let row = query_opt_c(ctx, &format!(r#"select {cols} from "variant" where "variant"."id" = $1"#), &[&id]).await?;
    let out = match row {
        Some(r) => {
            if patched {
                let product: Uuid = query_one_c(ctx, r#"select "product_id" from "variant" where "variant"."id" = $1"#, &[&id]).await?.get(0);
                outbox(ctx, "catalog.products_changed", json!({ "productIds": [product.to_string()] })).await?;
                outbox(ctx, "product.updated", json!({ "productId": product.to_string() })).await?;
            }
            row_v(&r)
        }
        None => V::Null,
    };
    record_change(ctx, "products.updateVariant", &i, &out).await;
    Ok(out)
}

/// `products.removeVariants`: refuses to leave a product without a variant.
pub async fn products_remove_variants(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_remove_variants"), &i)?;
    let raw = input.get("ids").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut ids = Vec::new();
    for r in &raw {
        ids.push(uid(r.as_str().unwrap_or_default())?);
    }
    let live = query_c(
        ctx,
        r#"select "variant"."id", "variant"."product_id", "product"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."archived_at" is null and "variant"."product_id" in (select "product_id" from "variant" where "variant"."id" = any($1)))"#,
        &[&ids],
    )
    .await?;
    let mut left: Vec<(Uuid, String, i64)> = Vec::new();
    for r in &live {
        let (vid, pid, title): (Uuid, Uuid, String) = (r.get(0), r.get(1), r.get(2));
        let n = match left.iter().position(|e| e.0 == pid) {
            Some(n) => n,
            None => {
                left.push((pid, title, 0));
                left.len() - 1
            }
        };
        if !ids.contains(&vid) {
            left[n].2 += 1;
        }
    }
    let blocked: Vec<V> = left.iter().filter(|e| e.2 == 0).map(|e| V::obj().set("productId", e.0.to_string()).set("title", e.1.clone()).build()).collect();
    let out = if !blocked.is_empty() {
        V::obj().set("ok", false).set("blocked", V::A(blocked)).build()
    } else {
        let removable: Vec<Uuid> = live.iter().map(|r| r.get::<_, Uuid>(0)).filter(|v| ids.contains(v)).collect();
        if !removable.is_empty() {
            remove_variants(ctx, &removable).await?;
        }
        sync_collections(ctx).await?;
        V::obj().set("ok", true).set("removed", removable.len() as i64).build()
    };
    record_change(ctx, "products.removeVariants", &i, &out).await;
    Ok(out)
}

fn bundle_error(problem: &str) -> super::Out {
    let msg = match problem {
        "self" => "A variant cannot be made from itself",
        "duplicate" => "Each item can be added once; change its quantity instead",
        "too_many" => "A variant can be made from at most 20 items",
        "bad_quantity" => "Quantity must be a whole number from 1 to 10,000",
        "component_missing" => "An item was not found or is archived",
        "component_is_bundle" => "An item is made from other items itself; pick the items that hold the stock",
        _ => "Other variants are made from this one, so it must keep its own stock",
    };
    let mut e = RpcError::new("BAD_REQUEST", 400, msg);
    e.data = Some(json!({ "code": format!("BUNDLE_{}", problem.to_uppercase()) }));
    super::Out::Err(e)
}

/// `products.setComponents`: the variant is made from other items (or holds its own stock again).
pub async fn products_set_components(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_set_components"), &i)?;
    let variant = uid_at(&input, "variantId")?;
    let comps_in = input.get("components").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut comps: Vec<(Uuid, i64)> = Vec::new();
    for c in &comps_in {
        comps.push((uid_at(c, "variantId")?, c.get("quantity").and_then(Value::as_i64).ok_or_else(|| back("input: quantity"))?));
    }
    let store = ctx.scope.member.store_id;
    let mut all: Vec<Uuid> = vec![variant];
    for c in &comps {
        if !all.contains(&c.0) {
            all.push(c.0);
        }
    }
    let locked: Vec<(Uuid, String, Uuid, String, bool)> = query_c(
        ctx,
        r#"select "variant"."id", "variant"."title", "variant"."product_id", "product"."title", ("variant"."archived_at" is not null or "product"."status" = 'archived') from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = any($1) and "variant"."store_id" = $2) order by "variant"."id" for update of "variant""#,
        &[&all, &store],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4)))
    .collect();
    let Some(target) = locked.iter().find(|l| l.0 == variant).cloned() else {
        return Err(bundle_error("component_missing"));
    };
    let ids: Vec<Uuid> = comps.iter().map(|c| c.0).collect();
    let bundles: Vec<Uuid> = if ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select distinct "variant_id" from "variant_component" where "variant_component"."variant_id" = any($1)"#, &[&ids]).await?.iter().map(|r| r.get(0)).collect()
    };
    let used: i32 = query_one_c(ctx, r#"select count(*)::int from "variant_component" where "variant_component"."component_variant_id" = $1"#, &[&variant]).await?.get(0);
    // `bundleProblem`.
    if !comps.is_empty() {
        let mut distinct = ids.clone();
        distinct.sort();
        distinct.dedup();
        let problem = if comps.len() > 20 {
            Some("too_many")
        } else if ids.contains(&variant) {
            Some("self")
        } else if distinct.len() != ids.len() {
            Some("duplicate")
        } else if comps.iter().any(|c| c.1 < 1 || c.1 > 10_000) {
            Some("bad_quantity")
        } else if let Some(p) = ids.iter().find_map(|id| match locked.iter().find(|l| l.0 == *id) {
            None => Some("component_missing"),
            Some(l) if l.4 => Some("component_missing"),
            Some(_) if bundles.contains(id) => Some("component_is_bundle"),
            _ => None,
        }) {
            Some(p)
        } else if used > 0 {
            Some("variant_is_component")
        } else {
            None
        };
        if let Some(p) = problem {
            return Err(bundle_error(p));
        }
    }
    let was = query_opt_c(
        ctx,
        r#"select 1 from "variant_component" inner join "variant" on "variant"."id" = "variant_component"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where "variant_component"."variant_id" = $1 limit 1"#,
        &[&variant],
    )
    .await?
    .is_some();
    if !was && !comps.is_empty() {
        let names: Vec<String> = comps
            .iter()
            .map(|c| {
                let label = locked.iter().find(|l| l.0 == c.0).map_or_else(|| "item".to_string(), |l| super::products::item_label(&l.3, &l.1));
                format!("{label} ×{}", c.1)
            })
            .collect();
        let note = format!("Now made from {}", names.join(", "));
        let rows = query_c(ctx, r#"select "location_id", "on_hand" from "inventory_level" where ("inventory_level"."variant_id" = $1 and "inventory_level"."on_hand" <> 0)"#, &[&variant]).await?;
        for r in &rows {
            let (loc, on): (Option<Uuid>, i32) = (r.get(0), r.get(1));
            let d = -on;
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "inventory_adjustment" ("id", "store_id", "variant_id", "location_id", "delta", "reason", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'other', $5)"#),
                &[&store, &variant, &loc, &d, &note],
            )
            .await?;
        }
    }
    exec_c(ctx, r#"delete from "variant_component" where "variant_component"."variant_id" = $1"#, &[&variant]).await?;
    for c in &comps {
        let q = c.1 as i32;
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "variant_component" ("id", "store_id", "variant_id", "component_variant_id", "quantity") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
            &[&store, &variant, &c.0, &q],
        )
        .await?;
    }
    let legacy = match comps.as_slice() {
        [only] if locked.iter().find(|l| l.0 == only.0).is_some_and(|l| l.2 == target.2) => Some(*only),
        _ => None,
    };
    let (src, mult): (Option<Uuid>, Option<i32>) = (legacy.map(|l| l.0), legacy.map(|l| l.1 as i32));
    exec_c(ctx, r#"update "variant" set "stock_source_variant_id" = $1, "stock_multiplier" = $2 where "variant"."id" = $3"#, &[&src, &mult, &variant]).await?;
    let available: i32 = query_one_c(
        ctx,
        r#"select coalesce(sum("inventory_level"."on_hand" - "inventory_level"."reserved"), 0)::int from "inventory_level" where ("inventory_level"."variant_id" = $1 and "inventory_level"."fulfils_online" = true)"#,
        &[&variant],
    )
    .await?
    .get(0);
    let out = V::obj()
        .set("variantId", s_at(&input, "variantId").unwrap_or_default())
        .set("components", V::J(Value::Array(comps_in)))
        .set("available", i64::from(available))
        .build();
    record_change(ctx, "products.setComponents", &i, &out).await;
    Ok(out)
}
