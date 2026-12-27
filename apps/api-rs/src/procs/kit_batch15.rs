//! Kit batch 15 (bulk round 4, 25 Dec): shared-service reads. Company contracts while they are
//! off (the usual case; on hands back), the loyalty points import dry run and members CSV, the
//! Quantity breaks preview product, and more below. Anything the copy cannot be sure of hands
//! back to TS.
use super::kit_writes_a::parse_in;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn precondition(msg: &'static str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

fn to_json(v: &V) -> Value {
    crate::rpc::encode(v, &mut vec![], &mut vec![])
}

async fn app_installed(ctx: &Ctx<'_>, app: &str) -> R<bool> {
    Ok(super::kit_batch4::app_entry(ctx, app).await?.0)
}

// ---- Company contracts (company-contracts.ts) ---------------------------------------------------

async fn contracts_on(ctx: &Ctx<'_>) -> R<bool> {
    let s = super::kit_batch2::contracts_settings(ctx, In::new(Value::Null)).await?;
    Ok(to_json(&s).get("enabled") == Some(&Value::Bool(true)))
}

/// `companyContracts.options`: null while contracts are off; on hands back.
pub async fn contracts_options(ctx: &Ctx<'_>, i: In) -> R<V> {
    parse_in(zprog!("in_contracts_by_company"), &i)?;
    if contracts_on(ctx).await? {
        return Err(hand_back("contracts on: options read price lists, drafts and earlier texts (TS answers)"));
    }
    Ok(V::Null)
}

/// `companyContracts.draftTerms`: null while contracts are off; on hands back.
pub async fn contracts_draft_terms(ctx: &Ctx<'_>, i: In) -> R<V> {
    parse_in(zprog!("in_contracts_draft_terms"), &i)?;
    if contracts_on(ctx).await? {
        return Err(hand_back("contracts on: signed terms and live catalog prices (TS answers)"));
    }
    Ok(V::Null)
}

/// `companyContracts.preview`: refused while contracts are off (`requireContracts`); on hands back.
pub async fn contracts_preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    parse_in(zprog!("in_contracts_preview"), &i)?;
    if contracts_on(ctx).await? {
        return Err(hand_back("contracts on: buildContractSnapshot (TS answers)"));
    }
    Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Contracts are not turned on for this store").with_data(json!({ "code": "CONTRACTS_OFF" }))))
}

// ---- Loyalty: import dry run and members CSV ----------------------------------------------------

const IMPORT_ROWS_MAX: usize = 20_000;

/// `Number(s)` for the cell texts a points file holds; anything past plain decimal digits
/// (hex, exponents, Infinity, signs other than a leading minus) hands back.
fn js_number_cell(s: &str) -> R<f64> {
    let t = super::input::js_trim(s);
    if t.is_empty() {
        return Ok(0.0);
    }
    let re = regex::Regex::new(r"^-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)$").expect("number regex");
    if re.is_match(t) {
        return t.parse::<f64>().map_err(|_| hand_back("points number"));
    }
    let js_numeric = regex::Regex::new(r"^(?:[+-]?(?:Infinity|(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)|0[xX][0-9a-fA-F]+|0[oO][0-7]+|0[bB][01]+)$").expect("js number regex");
    if js_numeric.is_match(t) {
        return Err(hand_back("a points cell JS Number() reads in its own way"));
    }
    // Not a number to JS: NaN.
    Ok(f64::NAN)
}

/// `strip ^"|"$` as the TS regex does (one quote at each end, independently).
fn strip_quotes(s: &str) -> &str {
    let s = s.strip_prefix('"').unwrap_or(s);
    s.strip_suffix('"').unwrap_or(s)
}

/// `parsePointsCsv` (core loyalty/members.ts).
#[allow(clippy::type_complexity)]
fn parse_points_csv(text: &str) -> R<(Vec<(String, f64)>, Vec<(usize, &'static str)>)> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if !text.is_ascii() {
        return Err(hand_back("a non-ASCII points file (JS case rules)"));
    }
    let lines: Vec<&str> = regex::Regex::new(r"\r?\n").expect("lines").split(text).filter(|l| !super::input::js_trim(l).is_empty()).collect();
    let head: Vec<String> = lines.first().copied().unwrap_or("").split(',').map(|h| strip_quotes(&super::input::js_trim(h).to_lowercase()).to_string()).collect();
    let ei = head.iter().position(|h| h == "email");
    let pi = head.iter().position(|h| h == "points");
    let (Some(ei), Some(pi)) = (ei, pi) else {
        return Ok((vec![], vec![(1, "Needs email and points columns")]));
    };
    let mut rows = vec![];
    let mut errors = vec![];
    for (i, l) in lines.iter().skip(1).enumerate() {
        let cells: Vec<String> = l.split(',').map(|c| strip_quotes(super::input::js_trim(c)).to_string()).collect();
        let email = cells.get(ei).cloned().unwrap_or_default().to_lowercase();
        // `Number(undefined)` is NaN; `Number('')` is 0.
        let points = match cells.get(pi) {
            None => f64::NAN,
            Some(c) => js_number_cell(c)?,
        };
        if !email.contains('@') {
            errors.push((i + 2, "No email"));
        } else if !(points.is_finite() && points.fract() == 0.0) || points < 0.0 {
            errors.push((i + 2, "Points must be a whole number"));
        } else {
            rows.push((email, points));
        }
    }
    Ok((rows, errors))
}

/// `loyalty.insights.previewImport`: what importing the file would do; changes nothing.
pub async fn loyalty_preview_import(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_preview_import"), &i)?;
    if !app_installed(ctx, "loyalty").await? {
        return Err(precondition("Install the Loyalty points app first"));
    }
    let csv = input["csv"].as_str().ok_or_else(|| hand_back("csv"))?;
    let (rows, errors) = parse_points_csv(csv)?;
    if rows.len() > IMPORT_ROWS_MAX {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("At most {IMPORT_ROWS_MAX} rows per file"))));
    }
    let points: f64 = rows.iter().fold(0.0, |a, r| a + r.1);
    let mut emails: Vec<String> = vec![];
    let mut seen = HashSet::new();
    for (e, _) in &rows {
        if seen.insert(e.clone()) {
            emails.push(e.clone());
        }
    }
    let (matched, new_members, unknown) = if emails.is_empty() {
        (0i64, 0i64, vec![])
    } else {
        let store = &ctx.scope.member.store_id;
        let found = query_c(ctx, r#"select "id", lower("email") from "customer" where "store_id" = $1 and lower("email") = any($2)"#, &[store, &emails]).await?;
        let ids: Vec<uuid::Uuid> = found.iter().map(|r| r.get(0)).collect();
        let members = if ids.is_empty() {
            0
        } else {
            query_c(ctx, r#"select "customer_id" from "loyalty_member" where "store_id" = $1 and "customer_id" = any($2)"#, &[store, &ids]).await?.len() as i64
        };
        let known: HashSet<String> = found.iter().filter_map(|r| r.get::<_, Option<String>>(1)).collect();
        let unknown: Vec<String> = emails.iter().filter(|e| !known.contains(*e)).cloned().collect();
        (found.len() as i64, found.len() as i64 - members, unknown)
    };
    let errs: Vec<Value> = errors.iter().take(100).map(|(l, m)| json!({ "line": l, "message": m })).collect();
    Ok(V::J(json!({
        "rows": rows.len(),
        "points": points as i64,
        "errors": errs,
        "errorCount": errors.len(),
        "matched": matched,
        "newMembers": new_members,
        "unknown": unknown.iter().take(100).collect::<Vec<_>>(),
        "unknownCount": unknown.len(),
    })))
}

/// The members CSV's own `csvCell` (no formula guard).
fn member_cell(v: &Value) -> String {
    let s = match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        other => other.to_string(),
    };
    if s.contains(['"', ',', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

/// `loyalty.members.export`: every member as CSV, through the members list's own pages.
pub async fn loyalty_members_export(ctx: &Ctx<'_>, _i: In) -> R<V> {
    if !app_installed(ctx, "loyalty").await? {
        return Err(precondition("Install the Loyalty points app first"));
    }
    let mut lines = vec!["email,name,status,tier,points,lifetime_points,total_spent".to_string()];
    for page in 1.. {
        let v = super::kit_batch8::members_list(ctx, In::new(json!({ "page": page, "perPage": 100, "sort": "joined", "dir": "asc" }))).await?;
        let j = to_json(&v);
        let rows = j["rows"].as_array().cloned().unwrap_or_default();
        for r in &rows {
            let spent = r["totalSpentPaise"].as_f64().ok_or_else(|| hand_back("totalSpentPaise"))?;
            let cells = [r["email"].clone(), r["name"].clone(), r["status"].clone(), r["tierName"].clone(), r["points"].clone(), r["lifetimePoints"].clone(), Value::String(format!("{:.2}", spent / 100.0))];
            lines.push(cells.iter().map(member_cell).collect::<Vec<_>>().join(","));
        }
        if rows.len() < 100 {
            break;
        }
        if page > 2_000 {
            return Err(hand_back("over 200,000 members"));
        }
    }
    Ok(V::obj().set("csv", format!("{}\n", lines.join("\n"))).build())
}

// ---- Quantity breaks › preview product (core quantity-breaks/preview.ts) -----------------------

/// `quantityBreaks.preview` (`dealPreview`).
pub async fn qb_preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_qb_preview"), &i)?;
    if !app_installed(ctx, "quantity-breaks").await? {
        return Err(precondition("Install the Quantity breaks app first"));
    }
    let store = &ctx.scope.member.store_id;
    let applies = input["appliesTo"].as_str().unwrap_or("all");
    let ids: Vec<uuid::Uuid> = input["appliesToIds"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().and_then(|s| s.parse().ok())).collect()).unwrap_or_default();
    let picked = if applies == "all" || ids.is_empty() {
        "true"
    } else if applies == "products" {
        r#""product"."id" = any($2)"#
    } else {
        r#""product"."id" in (select "collection_product"."product_id" from "collection_product" where "collection_product"."collection_id" = any($2))"#
    };
    let sql = format!( // rust-api-ok: the newest product on sale with a priced variant (one row, ties checked)
        r#"select "product"."id", "product"."title", "product"."handle", "product"."created_at" from "product" inner join "variant" on "variant"."product_id" = "product"."id" and "variant"."price_paise" is not null where "product"."store_id" = $1 and "product"."status" = 'active' and "product"."is_gift_card" = false and {picked} order by "product"."created_at" desc limit 1"#
    );
    let row = if picked == "true" { query_opt_c(ctx, &sql, &[store]).await? } else { query_opt_c(ctx, &sql, &[store, &ids]).await? };
    let Some(p) = row else { return Ok(V::Null) };
    let pid: uuid::Uuid = p.get(0);
    let created: chrono::DateTime<chrono::Utc> = p.get(3);
    let tie_sql = format!( // rust-api-ok: products at the same newest instant (TS's pick is not fixed then)
        r#"select count(distinct "product"."id")::int from "product" inner join "variant" on "variant"."product_id" = "product"."id" and "variant"."price_paise" is not null where "product"."store_id" = $1 and "product"."status" = 'active' and "product"."is_gift_card" = false and {picked} and "product"."created_at" = ${}"#,
        if picked == "true" { 2 } else { 3 }
    );
    let tie = if picked == "true" { query_opt_c(ctx, &tie_sql, &[store, &created]).await? } else { query_opt_c(ctx, &tie_sql, &[store, &ids, &created]).await? };
    if tie.map(|r| r.get::<_, i32>(0)).unwrap_or(0) > 1 {
        return Err(hand_back("two newest products at the same instant"));
    }
    let options = query_c(ctx, r#"select "id", "name", "position" from "product_option" where "product_id" = $1 order by "position""#, &[&pid]).await?;
    for w in options.windows(2) {
        if w[0].get::<_, i32>(2) == w[1].get::<_, i32>(2) {
            return Err(hand_back("two options at one position"));
        }
    }
    let values = query_c(
        ctx,
        r#"select "product_option_value"."id", "product_option_value"."value", "product_option_value"."option_id", "product_option_value"."position" from "product_option_value" inner join "product_option" on "product_option"."id" = "product_option_value"."option_id" where "product_option"."product_id" = $1 order by "product_option_value"."position""#,
        &[&pid],
    )
    .await?;
    {
        let mut seen: HashMap<(uuid::Uuid, i32), ()> = HashMap::new();
        for v in &values {
            if seen.insert((v.get(2), v.get(3)), ()).is_some() {
                return Err(hand_back("two option values at one position"));
            }
        }
    }
    let variants = query_c(
        ctx,
        r#"select "id", "title", "price_paise", "position" from "variant" where "product_id" = $1 and "hidden_on_store" = false and "archived_at" is null and "price_paise" is not null order by "position" limit 101"#,
        &[&pid],
    )
    .await?;
    for w in variants.windows(2) {
        if w[0].get::<_, i32>(3) == w[1].get::<_, i32>(3) {
            return Err(hand_back("two variants at one position"));
        }
    }
    let variants = &variants[..variants.len().min(100)];
    let links = query_c(
        ctx,
        r#"select "variant_option_value"."variant_id", "variant_option_value"."option_value_id" from "variant_option_value" inner join "variant" on "variant"."id" = "variant_option_value"."variant_id" where "variant"."product_id" = $1"#,
        &[&pid],
    )
    .await?;
    // No ORDER BY, as TS: the same statement on the same rows gives the same order.
    let opts: Vec<Value> = options
        .iter()
        .filter_map(|o| {
            let oid: uuid::Uuid = o.get(0);
            let vals: Vec<Value> = values.iter().filter(|v| v.get::<_, uuid::Uuid>(2) == oid).map(|v| json!({ "id": v.get::<_, uuid::Uuid>(0).to_string(), "value": v.get::<_, Option<String>>(1) })).collect();
            (!vals.is_empty()).then(|| json!({ "id": oid.to_string(), "name": o.get::<_, Option<String>>(1), "values": vals }))
        })
        .collect();
    let vars: Vec<Value> = variants
        .iter()
        .map(|v| {
            let vid: uuid::Uuid = v.get(0);
            let ov: Vec<String> = links.iter().filter(|l| l.get::<_, uuid::Uuid>(0) == vid).map(|l| l.get::<_, uuid::Uuid>(1).to_string()).collect();
            json!({ "id": vid.to_string(), "title": v.get::<_, Option<String>>(1), "pricePaise": v.get::<_, Option<i32>>(2).unwrap_or(0), "cap": null, "purchasable": true, "optionValueIds": ov })
        })
        .collect();
    Ok(V::J(json!({
        "handle": p.get::<_, String>(2),
        "product": { "id": pid.to_string(), "title": p.get::<_, String>(1), "options": opts, "variants": vars },
    })))
}

// ---- Online store › Menus: broken-link check (core navigation/link-check.ts) --------------------

const NAV_TYPES: [&str; 10] = ["home", "collection", "collections", "product", "page", "blog", "article", "policy", "search", "url"];
const POLICY_TYPES: [&str; 5] = ["refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information"];

struct NavItem {
    id: String,
    title: String,
    kind: String,
    value: Option<String>,
    children: Vec<NavItem>,
}

/// `isScriptUrl`.
fn is_script_url(v: &str) -> bool {
    let bare: String = v.chars().filter(|c| *c as u32 > 0x20).collect::<String>().to_lowercase();
    bare.starts_with("javascript:") || bare.starts_with("data:") || bare.starts_with("vbscript:")
}

/// `MenuItemsSchema` for inputs it accepts as they are; anything it would refuse or reshape in a
/// way the copy is not sure of hands back (TS answers with its own issues).
fn nav_items(v: &Value, level: usize, seen: &mut HashSet<String>, count: &mut usize) -> R<Vec<NavItem>> {
    let Value::Array(xs) = v else { return Err(hand_back("menu items: not an array")) };
    if xs.len() > 100 {
        return Err(hand_back("menu items: over 100 at one level"));
    }
    let mut out = vec![];
    for x in xs {
        let Value::Object(o) = x else { return Err(hand_back("menu item: not an object")) };
        let id = o.get("id").and_then(Value::as_str).ok_or_else(|| hand_back("menu item id"))?;
        let title = o.get("title").and_then(Value::as_str).ok_or_else(|| hand_back("menu item title"))?;
        let kind = o.get("type").and_then(Value::as_str).ok_or_else(|| hand_back("menu item type"))?;
        if !id.is_ascii() || !title.is_ascii() || id.is_empty() || id.len() > 64 || !NAV_TYPES.contains(&kind) {
            return Err(hand_back("menu item: id, title or type TS checks"));
        }
        let title = super::input::js_trim(title);
        if title.is_empty() || title.len() > 120 {
            return Err(hand_back("menu item title length"));
        }
        let value = match o.get("value") {
            None => None,
            Some(Value::String(s)) if s.is_ascii() => Some(super::input::js_trim(s).to_string()),
            Some(_) => return Err(hand_back("menu item value")),
        };
        if value.as_ref().is_some_and(|s| s.len() > 500) {
            return Err(hand_back("menu item value length"));
        }
        // `valueProblem`.
        if !["home", "search", "collections"].contains(&kind) {
            let ok = match value.as_deref() {
                None | Some("") => false,
                Some(v) if kind == "article" => regex::Regex::new(r"^[^/\s]+/[^/\s]+$").expect("article").is_match(v),
                Some(v) if kind == "policy" => POLICY_TYPES.contains(&v),
                Some(v) if kind == "url" => !is_script_url(v),
                Some(_) => true,
            };
            if !ok {
                return Err(hand_back("menu item value TS refuses"));
            }
        }
        if !seen.insert(id.to_string()) {
            return Err(hand_back("menu item ids repeat"));
        }
        *count += 1;
        let children = match o.get("children") {
            None => vec![],
            Some(c @ Value::Array(a)) => {
                if !a.is_empty() && level >= 3 {
                    return Err(hand_back("menu nests over three levels"));
                }
                nav_items(c, level + 1, seen, count)?
            }
            Some(_) => return Err(hand_back("menu item children")),
        };
        out.push(NavItem { id: id.to_string(), title: title.to_string(), kind: kind.to_string(), value, children });
    }
    Ok(out)
}

/// `itemPath`.
fn item_path(kind: &str, value: Option<&str>) -> Option<String> {
    match kind {
        "home" => return Some("/".into()),
        "search" => return Some("/search".into()),
        "collections" => return Some("/collections".into()),
        _ => {}
    }
    let v = super::input::js_trim(value?);
    if v.is_empty() {
        return None;
    }
    if kind == "url" {
        return (!is_script_url(v)).then(|| v.to_string());
    }
    let prefix = match kind {
        "product" => "/products/",
        "collection" => "/collections/",
        "page" => "/pages/",
        "blog" | "article" => "/blogs/",
        _ => "/policies/",
    };
    Some(format!("{prefix}{v}"))
}

/// `normaliseRedirectPath` for ASCII paths without escapes or a scheme (others hand back).
fn redirect_path(input: &str) -> R<String> {
    let mut value = super::input::js_trim(input).to_string();
    if value.len() >= 7 && (value[..7].eq_ignore_ascii_case("http://") || value.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("https://"))) {
        return Err(hand_back("a full URL in a menu (new URL)"));
    }
    value = value.split(['?', '#']).next().unwrap_or("").to_string();
    if value.contains('%') || !value.is_ascii() {
        return Err(hand_back("a menu path with escapes (decodeURI)"));
    }
    if !value.starts_with('/') {
        value = format!("/{value}");
    }
    value = regex::Regex::new(r"/{2,}").expect("slashes").replace_all(&value, "/").to_string();
    if value.len() > 1 {
        value = value.trim_end_matches('/').to_string();
        if value.is_empty() {
            value = String::new();
        }
    }
    Ok(value.to_lowercase())
}

struct Target {
    item_id: String,
    title: String,
    path: String,
    kind: &'static str,
    value: String,
}

fn link_target(item: &NavItem) -> R<Option<(String, &'static str, String)>> {
    let Some(path) = item_path(&item.kind, item.value.as_deref()) else { return Ok(None) };
    let checkable = ["product", "collection", "page", "blog", "article", "policy"];
    if let Some(k) = checkable.iter().find(|k| **k == item.kind) {
        if let Some(v) = item.value.as_deref().filter(|v| !v.is_empty()) {
            return Ok(Some((path, k, super::input::js_trim(v).to_string())));
        }
    }
    if item.kind != "url" || !path.starts_with('/') {
        return Ok(None);
    }
    let clean = redirect_path(&path)?;
    let internal: [(&str, &'static str); 6] = [
        (r"^/products/([^/?#]+)$", "product"),
        (r"^/collections/([^/?#]+)$", "collection"),
        (r"^/pages/([^/?#]+)$", "page"),
        (r"^/blogs/([^/?#]+/[^/?#]+)$", "article"),
        (r"^/blogs/([^/?#]+)$", "blog"),
        (r"^/policies/([^/?#]+)$", "policy"),
    ];
    for (re, kind) in internal {
        if let Some(m) = regex::Regex::new(re).expect("internal").captures(&clean) {
            let v = m.get(1).map(|x| x.as_str()).unwrap_or("");
            if !v.is_empty() && !(kind == "collection" && v == "all") {
                return Ok(Some((path, kind, v.to_string())));
            }
        }
    }
    Ok(None)
}

fn collect_targets(items: &[NavItem], out: &mut Vec<Target>) -> R<()> {
    for item in items {
        if let Some((path, kind, value)) = link_target(item)? {
            out.push(Target { item_id: item.id.clone(), title: item.title.clone(), path, kind, value });
        }
        collect_targets(&item.children, out)?;
    }
    Ok(())
}

fn uniq_values(targets: &[Target], kind: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    targets.iter().filter(|t| t.kind == kind).map(|t| t.value.clone()).filter(|v| seen.insert(v.clone())).collect()
}

/// `navigation.checkLinks`.
pub async fn nav_check_links(ctx: &Ctx<'_>, i: In) -> R<V> {
    let Value::Object(o) = i.raw() else { return Err(hand_back("input: not an object")) };
    let mut count = 0;
    let items = nav_items(o.get("items").unwrap_or(&Value::Null), 1, &mut HashSet::new(), &mut count)?;
    if count > 100 {
        return Err(hand_back("a menu over 100 items"));
    }
    let mut targets = vec![];
    collect_targets(&items, &mut targets)?;
    if targets.is_empty() {
        return Ok(V::A(vec![]));
    }
    let store = &ctx.scope.member.store_id;
    let mut live: HashMap<String, bool> = HashMap::new();
    let set = |live: &mut HashMap<String, bool>, key: String, v: bool| -> R<()> {
        if live.insert(key, v).is_some_and(|old| old != v) {
            return Err(hand_back("two rows for one handle in different cases"));
        }
        Ok(())
    };
    let products = uniq_values(&targets, "product");
    if !products.is_empty() {
        for r in query_c(ctx, r#"select "handle", "status" from "product" where "store_id" = $1 and "handle" = any($2)"#, &[store, &products]).await? {
            set(&mut live, format!("product:{}", r.get::<_, String>(0).to_lowercase()), r.get::<_, String>(1) == "active")?;
        }
    }
    let collections = uniq_values(&targets, "collection");
    if !collections.is_empty() {
        for r in query_c(ctx, r#"select "handle", "status" from "collection" where "store_id" = $1 and "handle" = any($2)"#, &[store, &collections]).await? {
            set(&mut live, format!("collection:{}", r.get::<_, String>(0).to_lowercase()), r.get::<_, String>(1) == "active")?;
        }
    }
    let mut pages = uniq_values(&targets, "page");
    pages.extend(uniq_values(&targets, "policy").into_iter().filter(|v| POLICY_TYPES.contains(&v.as_str())));
    if !pages.is_empty() {
        for r in query_c(ctx, r#"select "handle", "published_at" is not null from "page" where "store_id" = $1 and "handle" = any($2)"#, &[store, &pages]).await? {
            let h = r.get::<_, String>(0).to_lowercase();
            let p: bool = r.get(1);
            set(&mut live, format!("page:{h}"), p)?;
            set(&mut live, format!("policy:{h}"), p)?;
        }
    }
    let articles = uniq_values(&targets, "article");
    let mut blogs: Vec<String> = uniq_values(&targets, "blog");
    blogs.extend(articles.iter().map(|v| v.split('/').next().unwrap_or("").to_string()));
    blogs.retain(|b| !b.is_empty());
    let mut seen_b = HashSet::new();
    blogs.retain(|b| seen_b.insert(b.clone()));
    if !blogs.is_empty() {
        let rows = query_c(ctx, r#"select "id", "handle" from "blog" where "store_id" = $1 and "handle" = any($2)"#, &[store, &blogs]).await?;
        for r in &rows {
            set(&mut live, format!("blog:{}", r.get::<_, String>(1).to_lowercase()), true)?;
        }
        if !articles.is_empty() && !rows.is_empty() {
            let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
            let handles: Vec<String> = articles.iter().map(|v| v.split('/').nth(1).unwrap_or("").to_string()).collect();
            let posts = query_c(
                ctx,
                r#"select "blog"."handle", "article"."handle", ("article"."status" = 'published' or ("article"."status" = 'scheduled' and "article"."published_at" <= now())) from "article" inner join "blog" on "blog"."id" = "article"."blog_id" where "article"."blog_id" = any($1) and "article"."handle" = any($2)"#,
                &[&ids, &handles],
            )
            .await?;
            for p in posts {
                let Some(l) = p.get::<_, Option<bool>>(2) else { return Err(hand_back("a scheduled post without a date (null liveness)")) };
                set(&mut live, format!("article:{}/{}", p.get::<_, String>(0), p.get::<_, String>(1)).to_lowercase(), l)?;
            }
        }
    }
    struct Problem {
        item_id: String,
        title: String,
        path: String,
        missing: bool,
    }
    let mut problems = vec![];
    for t in &targets {
        let known = if t.kind == "policy" && !POLICY_TYPES.contains(&t.value.as_str()) { None } else { live.get(&format!("{}:{}", t.kind, t.value.to_lowercase())).copied() };
        if known == Some(true) {
            continue;
        }
        problems.push(Problem { item_id: t.item_id.clone(), title: t.title.clone(), path: t.path.clone(), missing: known.is_none() });
    }
    let mut to: HashMap<String, String> = HashMap::new();
    if problems.iter().any(|p| p.missing) {
        let mut paths = vec![];
        for p in problems.iter().filter(|p| p.missing) {
            let n = redirect_path(&p.path)?;
            if !paths.contains(&n) {
                paths.push(n);
            }
        }
        for r in query_c(ctx, r#"select "path", "target" from "url_redirect" where "store_id" = $1 and "path" = any($2)"#, &[store, &paths]).await? {
            if to.insert(r.get(0), r.get(1)).is_some() {
                return Err(hand_back("two redirects for one path"));
            }
        }
    }
    let mut out = vec![];
    for p in problems {
        let mut o = serde_json::Map::new();
        o.insert("itemId".into(), Value::String(p.item_id));
        o.insert("title".into(), Value::String(p.title));
        o.insert("path".into(), Value::String(p.path.clone()));
        o.insert("problem".into(), Value::String(if p.missing { "missing" } else { "hidden" }.into()));
        if p.missing {
            if let Some(t) = to.get(&redirect_path(&p.path)?) {
                o.insert("redirectTo".into(), Value::String(t.clone()));
            }
        }
        out.push(V::J(Value::Object(o)));
    }
    Ok(V::A(out))
}

// ---- Inbox › polling sync (core inbox/events.ts `inboxSync`) ------------------------------------

/// `replayFloorId(lastId)`: a UUIDv7 five seconds earlier, or None.
fn replay_floor_id(last: Option<&str>) -> Option<(String, i64)> {
    let last = last?;
    let re = regex::Regex::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").expect("uuid7");
    if !re.is_match(last) {
        return None;
    }
    let hex: String = last.replace('-', "").chars().take(12).collect();
    let ms = i64::from_str_radix(&hex, 16).ok()? - 5000;
    let h = format!("{:012x}", ms.max(0));
    Some((format!("{}-{}-7000-8000-000000000000", &h[..8], &h[8..12]), ms.max(0)))
}

/// `inbox.sync`: what changed since `since`, for the admin's 4-second poll.
pub async fn inbox_sync(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbox_sync"), &i)?;
    let since = input.get("since").and_then(Value::as_str).map(String::from);
    // `requireInstalled` runs inside `inbox.counts` before anything else is read.
    let counts = super::kit_batch2::inbox_counts(ctx, In::new(Value::Null)).await?;
    let floor = replay_floor_id(since.as_deref());
    let (messages, conversations) = match &floor {
        None => (vec![], vec![]),
        Some((f, ms)) => {
            let fid: uuid::Uuid = f.parse().map_err(|_| hand_back("floor id"))?;
            let m = query_c(
                ctx,
                r#"select "id", "conversation_id", "sender", "member_user_id", "kind", "body", "payload", "client_id", "delivery_status", "created_at" from "inbox_message" where "inbox_message"."id" > $1 order by "inbox_message"."id" asc limit 200"#,
                &[&fid],
            )
            .await?;
            let at = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(*ms).ok_or_else(|| hand_back("floor time"))?;
            // rust-api-ok: TS reads these 200 rows without an order; the same statement, the same rows
            let c = query_c(
                ctx,
                r#"select "id", "status", "unread_staff", "updated_at" from "inbox_conversation" where "inbox_conversation"."updated_at" >= $1 limit 200"#,
                &[&at],
            )
            .await?;
            (m, c)
        }
    };
    let cursor: V = match messages.last() {
        Some(m) => super::cell(m, 0),
        None => match &since {
            Some(s) => V::from(s.clone()),
            None => {
                let last = query_opt_c(ctx, r#"select "id" from "inbox_message" order by "inbox_message"."id" desc limit 1"#, &[]).await?;
                last.map(|r| super::cell(&r, 0)).unwrap_or(V::Null)
            }
        },
    };
    let msgs: Vec<V> = messages
        .iter()
        .map(|m| {
            let payload = super::cell(m, 6);
            V::obj()
                .set("id", super::cell(m, 0))
                .set("conversationId", super::cell(m, 1))
                .set("sender", super::cell(m, 2))
                .set("memberUserId", super::cell(m, 3))
                .set("kind", super::cell(m, 4))
                .set("body", super::cell(m, 5))
                .set("payload", payload)
                .set("clientId", super::cell(m, 7))
                .set("deliveryStatus", super::cell(m, 8))
                .set("createdAt", super::cell(m, 9))
                .build()
        })
        .collect();
    let convs: Vec<V> = conversations
        .iter()
        .map(|c| V::obj().set("id", super::cell(c, 0)).set("status", super::cell(c, 1)).set("unreadStaff", super::cell(c, 2)).set("updatedAt", super::cell(c, 3)).build())
        .collect();
    Ok(V::obj().set("cursor", cursor).set("messages", V::A(msgs)).set("conversations", V::A(convs)).set("counts", counts).build())
}

// ---- Markets › Catalogs › Export prices (core markets/catalog-price-csv.ts) ---------------------

/// `catalogs.exportPrices` (`catalogPriceExport`).
pub async fn catalog_export_prices(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_catalog_export_prices"), &i)?;
    let id: uuid::Uuid = input["id"].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| hand_back("id"))?;
    let Some(row) = query_opt_c(ctx, r#"select "scope" from "catalog" where "catalog"."id" = $1"#, &[&id]).await? else {
        return Err(super::kit::not_found("Catalog not found"));
    };
    let scope: String = row.get(0);
    let abroad: Vec<String> = query_c(ctx, r#"select distinct "currency" from "market" where ("market"."catalog_id" = $1 and "market"."currency" <> 'INR') order by "market"."currency" asc"#, &[&id])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let prices = query_c(
        ctx,
        r#"select "variant_id", "currency", "amount_minor", "compare_at_minor" from "catalog_price" where "catalog_price"."catalog_id" = $1 order by "catalog_price"."currency" asc"#,
        &[&id],
    )
    .await?;
    let mut by_variant: HashMap<uuid::Uuid, Vec<(String, V, V)>> = HashMap::new();
    for p in &prices {
        by_variant.entry(p.get(0)).or_default().push((p.get(1), super::cell(p, 2), super::cell(p, 3)));
    }
    let included = if scope == "all" {
        "true".to_string()
    } else {
        r#""product"."id" in (
    select cp.product_id from "catalog_product" cp where cp.catalog_id = $1
    union
    select col.product_id from "catalog_collection" cc
      join "collection_product" col on col.collection_id = cc.collection_id
     where cc.catalog_id = $1)"#
            .to_string()
    };
    let sql = format!( // rust-api-ok: every live variant, capped at 20,000 rows (+1 to see a tie at the edge)
        r#"select "variant"."id", "product"."handle", "product"."title", "variant"."title", "variant"."sku", {included}, "product"."id", "variant"."position" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("product"."status" = 'active' and "product"."is_system_test" = false and "variant"."archived_at" is null) order by "product"."title" asc, "product"."id" asc, "variant"."position" asc limit 20001"#
    );
    let rows = if scope == "all" { query_c(ctx, &sql, &[]).await? } else { query_c(ctx, &sql, &[&id]).await? };
    for w in rows.windows(2) {
        if w[0].get::<_, uuid::Uuid>(6) == w[1].get::<_, uuid::Uuid>(6) && w[0].get::<_, i32>(7) == w[1].get::<_, i32>(7) {
            return Err(hand_back("two variants at one position"));
        }
    }
    let mut out = vec![];
    for r in rows.iter().take(20_000) {
        let vid: uuid::Uuid = r.get(0);
        let own = by_variant.get(&vid).cloned().unwrap_or_default();
        let mut currencies: Vec<String> = vec![];
        for c in abroad.iter().chain(own.iter().map(|o| &o.0)) {
            if !currencies.contains(c) {
                currencies.push(c.clone());
            }
        }
        let list: Vec<Option<String>> = if currencies.is_empty() { vec![None] } else { currencies.into_iter().map(Some).collect() };
        for c in list {
            let price = c.as_ref().and_then(|c| own.iter().find(|o| &o.0 == c));
            out.push(
                V::obj()
                    .set("handle", super::cell(r, 1))
                    .set("title", super::cell(r, 2))
                    .set("variantTitle", super::cell(r, 3))
                    .set("sku", super::cell(r, 4))
                    .set("included", r.get::<_, Option<bool>>(5).unwrap_or(false))
                    .set("amountMinor", price.map(|p| p.1.clone()).unwrap_or(V::Null))
                    .set("compareAtMinor", price.map(|p| p.2.clone()).unwrap_or(V::Null))
                    .set("currency", c.map(V::from).unwrap_or(V::Null))
                    .build(),
            );
        }
    }
    Ok(V::A(out))
}

// ---- Inbox › message cards (core inbox/panel.ts `messageCards`) --------------------------------

fn card_ids(payload: &Value, key: &str) -> Vec<String> {
    match payload.get(key) {
        Some(Value::Array(xs)) => xs.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
        Some(Value::String(s)) => vec![s.clone()],
        _ => vec![],
    }
}

fn uniq_ids(xs: impl Iterator<Item = String>) -> R<Vec<uuid::Uuid>> {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for x in xs {
        if !seen.insert(x.clone()) {
            continue;
        }
        if !super::kit_writes_a::is_uuid(&x) {
            return Err(hand_back("a card id that is not a uuid (Postgres refuses it in TS)"));
        }
        let u: uuid::Uuid = x.parse().map_err(|_| hand_back("card id"))?;
        out.push(u);
    }
    Ok(out)
}

/// JS `Number(x)` for a JSON value (None for NaN): what a loose `<` turns the right side into.
fn js_to_number(v: &Value) -> Option<f64> {
    match v {
        Value::Null => Some(0.0),
        Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
        Value::Number(n) => n.as_f64(),
        Value::String(t) => super::askai_actions::js_number(t),
        // `String([x])` is `String(x)` (null → ""); two or more join with a comma, never a number.
        Value::Array(xs) => match xs.as_slice() {
            [] => Some(0.0),
            [Value::Null] => Some(0.0),
            [x @ (Value::Number(_) | Value::String(_) | Value::Array(_))] => js_to_number(x),
            _ => None,
        },
        Value::Object(_) => None,
    }
}

/// `productCards`: title, first picture, lowest price and the variant "Add to cart" adds.
pub(super) async fn inbox_product_cards(ctx: &Ctx<'_>, ids: &[uuid::Uuid]) -> R<serde_json::Map<String, Value>> {
    let mut out = serde_json::Map::new();
    if ids.is_empty() {
        return Ok(out);
    }
    let rows = query_c(
        ctx,
        r#"select "id", "title", "handle", "status", "preorder_campaign_id", "preorder_enabled", "preorder_limit", "preorder_own" from "product" where "product"."id" = any($1)"#,
        &[&ids],
    )
    .await?;
    let sql = format!( // rust-api-ok: the shared sellable-stock subquery
        r#"select "variant"."id", "variant"."product_id", "variant"."price_paise", "variant"."track_inventory", "sellable_stock"."on_hand", "sellable_stock"."reserved", "variant"."preorder_override" from "variant" left join {} on "sellable_stock"."variant_id" = "variant"."id" where ("variant"."product_id" = any($1) and "variant"."archived_at" is null) order by "variant"."price_paise" asc"#,
        super::dashboard::SELLABLE_STOCK
    );
    let variants = query_c(ctx, &sql, &[&ids]).await?;
    let images = query_c(
        ctx,
        r#"select "product_media"."product_id", "media"."url", "product_media"."position" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where "product_media"."product_id" = any($1) order by "product_media"."position" asc"#,
        &[&ids],
    )
    .await?;
    let campaign_ids: Vec<uuid::Uuid> = rows.iter().filter_map(|r| r.get::<_, Option<uuid::Uuid>>(4)).collect();
    // id → (status, channels, market_ids empty?, limit)
    let mut campaigns: HashMap<uuid::Uuid, (String, Vec<String>, Option<i32>)> = HashMap::new();
    if !campaign_ids.is_empty() {
        for c in query_c(ctx, r#"select "id", "status", "channels", "limit" from "preorder_campaign" where "preorder_campaign"."id" = any($1)"#, &[&campaign_ids]).await? {
            campaigns.insert(c.get(0), (c.get(1), c.get(2), c.get(3)));
        }
    }
    for r in &rows {
        let pid: uuid::Uuid = r.get(0);
        let own: Vec<&tokio_postgres::Row> = variants.iter().filter(|v| v.get::<_, uuid::Uuid>(1) == pid).collect();
        // `campaignApplies` with no market: active and selling on the online store.
        let campaign = r
            .get::<_, Option<uuid::Uuid>>(4)
            .and_then(|c| campaigns.get(&c))
            .filter(|c| c.0 == "active" && c.1.iter().any(|ch| ch == "online_store"));
        let own_fields: Vec<String> = r.get(7);
        let (base_on, base_limit) = match campaign {
            Some(c) => (true, if own_fields.iter().any(|f| f == "limit") { r.get::<_, Option<i32>>(6) } else { c.2 }),
            None => (r.get::<_, bool>(5), r.get::<_, Option<i32>>(6)),
        };
        let free = |v: &tokio_postgres::Row| v.get::<_, Option<i32>>(4).unwrap_or(0) as i64 - v.get::<_, Option<i32>>(5).unwrap_or(0) as i64;
        let in_stock = |v: &tokio_postgres::Row| -> R<bool> { Ok(!v.get::<_, bool>(3) || free(v) > 0) };
        // `resolvePreorderSettings` then `s.limit == null || Math.max(0, reserved - onHand) < s.limit`,
        // with JS's loose `<` for a limit that is not a plain number. A non-object override (a
        // falsy one, or one without `enabled`/`limit` keys) leaves the product's settings.
        let preorderable = |v: &tokio_postgres::Row| -> R<bool> {
            let o: Option<Value> = v.get(6);
            let (on, limit): (bool, Option<Value>) = match o {
                Some(Value::Object(m)) => {
                    let on = base_on && m.get("enabled") != Some(&Value::Bool(false));
                    let limit = match m.get("limit") {
                        None | Some(Value::Null) => base_limit.map(Value::from),
                        Some(x) => Some(x.clone()),
                    };
                    (on, limit)
                }
                _ => (base_on, base_limit.map(Value::from)),
            };
            if !on || v.get::<_, Option<i32>>(2).is_none() {
                return Ok(false);
            }
            let short = (-free(v)).max(0) as f64;
            Ok(match limit {
                None => true,
                Some(l) => js_to_number(&l).is_some_and(|n| short < n),
            })
        };
        // `own.find(...)`: the first match in the SQL's price order. Both sides run the same
        // `order by price_paise asc` on the same rows, so Postgres hands both the same tie order.
        let pick = |test: &dyn Fn(&tokio_postgres::Row) -> R<bool>| -> R<Option<usize>> {
            for (k, v) in own.iter().enumerate() {
                if test(v)? {
                    return Ok(Some(k));
                }
            }
            Ok(None)
        };
        let buyable = match pick(&in_stock)? {
            Some(k) => Some(k),
            None => pick(&preorderable)?,
        };
        let mine: Vec<&tokio_postgres::Row> = images.iter().filter(|i| i.get::<_, uuid::Uuid>(0) == pid).collect();
        if mine.len() > 1 && mine[0].get::<_, i32>(2) == mine[1].get::<_, i32>(2) && mine[0].get::<_, String>(1) != mine[1].get::<_, String>(1) {
            return Err(hand_back("two pictures at the first position"));
        }
        let active = r.get::<_, String>(3) == "active";
        let mut card = serde_json::Map::new();
        card.insert("id".into(), Value::String(pid.to_string()));
        card.insert("title".into(), Value::String(r.get(1)));
        card.insert("handle".into(), Value::String(r.get(2)));
        card.insert("imageUrl".into(), mine.first().map(|i| Value::String(i.get(1))).unwrap_or(Value::Null));
        card.insert("minPricePaise".into(), own.first().and_then(|v| v.get::<_, Option<i32>>(2)).map(Value::from).unwrap_or(Value::Null));
        card.insert("active".into(), Value::Bool(active));
        card.insert("variantId".into(), buyable.map(|k| Value::String(own[k].get::<_, uuid::Uuid>(0).to_string())).unwrap_or(Value::Null));
        card.insert("available".into(), Value::Bool(active && buyable.is_some()));
        out.insert(pid.to_string(), Value::Object(card));
    }
    Ok(out)
}

/// `inbox.cards`.
pub async fn inbox_cards(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbox_cards"), &i)?;
    super::kit::require_app(ctx, "inbox", "Install the Inbox app first").await?;
    let messages = input["messages"].as_array().cloned().unwrap_or_default();
    let of = |kind: &str, key: &str| messages.iter().filter(|m| m["kind"] == kind).flat_map(|m| card_ids(&m["payload"], key)).collect::<Vec<_>>();
    let product_ids = uniq_ids(of("product", "productIds").into_iter())?;
    let discount_ids = uniq_ids(of("discount", "discountId").into_iter())?;
    let products = inbox_product_cards(ctx, &product_ids).await?;
    let mut discounts = serde_json::Map::new();
    if !discount_ids.is_empty() {
        let now = chrono::Utc::now();
        for d in query_c(ctx, r#"select "id", "code", "title", "kind", "status", "starts_at", "ends_at" from "discount" where "discount"."id" = any($1)"#, &[&discount_ids]).await? {
            let code: Option<String> = d.get(1);
            let starts: Option<chrono::DateTime<chrono::Utc>> = d.get(5);
            let ends: Option<chrono::DateTime<chrono::Utc>> = d.get(6);
            let active = d.get::<_, String>(3) == "code"
                && code.as_deref().is_some_and(|c| !c.is_empty())
                && d.get::<_, String>(4) == "active"
                && starts.is_none_or(|s| s <= now)
                && ends.is_none_or(|e| e > now);
            let id: uuid::Uuid = d.get(0);
            discounts.insert(
                id.to_string(),
                serde_json::json!({ "id": id.to_string(), "code": code, "title": d.get::<_, String>(2), "active": active }),
            );
        }
    }
    Ok(V::J(serde_json::json!({ "products": products, "discounts": discounts })))
}

// ---- Markets › Rollouts › clash check (core rollouts/service.ts `rolloutConflicts`) -------------

/// `windowOf` in ms; None without a start.
fn rollout_window(kind: &str, starts: Option<i64>, ends: Option<i64>, audience: bool) -> Option<(i64, i64)> {
    let start = starts?;
    let end = if kind == "event" || audience { (if kind == "event" { ends } else { None }).unwrap_or(8_640_000_000_000_000) } else { start };
    Some((start, end))
}

fn overlaps(a: Option<(i64, i64)>, b: Option<(i64, i64)>) -> bool {
    matches!((a, b), (Some(a), Some(b)) if a.0 <= b.1 && b.0 <= a.1)
}

fn iso_ms(v: &Value) -> R<Option<i64>> {
    match v {
        Value::Null => Ok(None),
        Value::String(s) => chrono::DateTime::parse_from_rfc3339(s).map(|d| Some(d.timestamp_millis())).map_err(|_| hand_back("parsed date")),
        _ => Err(hand_back("parsed date")),
    }
}

fn rollout_invalid(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// `rollouts.checkConflicts`.
pub async fn rollout_check_conflicts(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_rollout_check_conflicts"), &i)?;
    let self_id: Option<uuid::Uuid> = match &p["id"] {
        Value::String(s) => Some(s.parse().map_err(|_| hand_back("id"))?),
        _ => None,
    };
    let changes = p["changes"].as_array().cloned().unwrap_or_default();
    let kind = p["kind"].as_str().unwrap_or("launch").to_string();
    let mine = rollout_window(&kind, iso_ms(&p["startsAt"])?, iso_ms(&p["endsAt"])?, !p["audience"].is_null());
    let others = query_c(
        ctx,
        r#"select "id", "name", "kind", "starts_at", "ends_at", "audience" from "rollout" where ("rollout"."status" in ('draft', 'scheduled', 'active', 'paused') and ($1::uuid is null or "rollout"."id" <> $1))"#,
        &[&self_id],
    )
    .await?;
    let ids: Vec<uuid::Uuid> = others.iter().map(|o| o.get(0)).collect();
    let theirs_all = if ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "rollout_id", "kind", "target_id" from "rollout_change" where "rollout_change"."rollout_id" = any($1) order by "rollout_change"."created_at" asc, "rollout_change"."id" asc"#, &[&ids]).await?
    };
    let target = |c: &Value, k: &str| c[k].as_str().map(|s| s.to_lowercase());
    let mut out: Vec<(String, String, String, String)> = vec![];
    for o in &others {
        let oid: uuid::Uuid = o.get(0);
        let name: String = o.get(1);
        let okind: String = o.get(2);
        let audience: Option<Value> = o.get(5);
        let theirs: Vec<(String, Option<String>)> = theirs_all
            .iter()
            .filter(|t| t.get::<_, uuid::Uuid>(0) == oid)
            .map(|t| (t.get::<_, String>(1), t.get::<_, Option<uuid::Uuid>>(2).map(|u| u.to_string())))
            .collect();
        let when = rollout_window(
            &okind,
            o.get::<_, Option<chrono::DateTime<chrono::Utc>>>(3).map(|d| d.timestamp_millis()),
            o.get::<_, Option<chrono::DateTime<chrono::Utc>>>(4).map(|d| d.timestamp_millis()),
            audience.is_some_and(|a| !a.is_null()),
        );
        let has = |k: &str, id: Option<String>| theirs.iter().any(|t| t.0 == k && (id.is_none() || t.1 == id));
        for c in &changes {
            let ck = c["kind"].as_str().unwrap_or("");
            let id_str = |k: &str| -> R<Option<String>> {
                let raw = c[k].as_str().unwrap_or("");
                // TS compares the text as sent with the lower-case id Postgres returns.
                if raw != raw.to_lowercase() {
                    return Err(hand_back("an upper-case id in a rollout change"));
                }
                Ok(target(c, k))
            };
            let mut push = |msg: String| out.push(("block".into(), oid.to_string(), name.clone(), msg));
            if ck == "discount" && has("discount", id_str("discountId")?) {
                push(format!("A discount here is already in “{name}”."));
            }
            if ck == "catalog" && has("catalog", id_str("catalogId")?) && overlaps(mine, when) {
                push(format!("“{name}” changes a catalog here at the same time."));
            }
            if (ck == "theme" || ck == "checkout_branding") && theirs.iter().any(|t| t.0 == ck) && overlaps(mine, when) {
                push(if ck == "theme" { format!("“{name}” changes the theme at the same time.") } else { format!("“{name}” changes the checkout at the same time.") });
            }
        }
    }
    let clashing: HashSet<&String> = out.iter().map(|c| &c.1).collect();
    if clashing.len() > 1 {
        return Err(hand_back("clashes with two rollouts (TS reads them in no set order)"));
    }
    if let Some(t) = changes.iter().find(|c| c["kind"] == "theme") {
        let tid: uuid::Uuid = t["themeId"].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| hand_back("themeId"))?;
        if query_opt_c(ctx, r#"select "id" from "theme" where "theme"."id" = $1"#, &[&tid]).await?.is_none() {
            out.push(("warn".into(), String::new(), String::new(), "The theme to publish no longer exists.".into()));
        }
    }
    let discount_ids: Vec<String> = changes.iter().filter(|c| c["kind"] == "discount").filter_map(|c| c["discountId"].as_str().map(String::from)).collect();
    if !discount_ids.is_empty() {
        let distinct: HashSet<&String> = discount_ids.iter().collect();
        let uuids: Vec<uuid::Uuid> = discount_ids.iter().filter_map(|s| s.parse().ok()).collect();
        let found = query_c(ctx, r#"select "id" from "discount" where "discount"."id" = any($1)"#, &[&uuids]).await?;
        if found.len() != distinct.len() {
            return Err(rollout_invalid("A discount in this rollout does not exist"));
        }
    }
    let mut catalog_ids: Vec<String> = vec![];
    for c in changes.iter().filter(|c| c["kind"] == "catalog") {
        let id = c["catalogId"].as_str().unwrap_or("").to_string();
        if !catalog_ids.contains(&id) {
            catalog_ids.push(id);
        }
    }
    if !catalog_ids.is_empty() {
        let uuids: Vec<uuid::Uuid> = catalog_ids.iter().filter_map(|s| s.parse().ok()).collect();
        let found = query_c(ctx, r#"select "id" from "catalog" where "catalog"."id" = any($1)"#, &[&uuids]).await?;
        if found.len() != catalog_ids.len() {
            return Err(rollout_invalid("A catalog in this rollout does not exist"));
        }
        for c in changes.iter().filter(|c| c["kind"] == "catalog") {
            if c["priceAdjustmentBp"].as_i64() != Some(0) || c["includeCompareAt"] != Value::Bool(true) {
                return Err(hand_back("a catalog price change (problemWith reads the markets)"));
            }
        }
    }
    let mut seen = HashSet::new();
    let list: Vec<V> = out
        .into_iter()
        .filter(|c| seen.insert((c.1.clone(), c.3.clone())))
        .map(|(level, id, name, message)| V::J(serde_json::json!({ "level": level, "rolloutId": id, "rolloutName": name, "message": message })))
        .collect();
    Ok(V::A(list))
}

// ---- Returns › Create claim (api aftercare.service.ts `claimOrder` + core `warrantyState`) -------

/// `aftercare.getClaimOrder`: the order, and each item's cover.
pub async fn aftercare_claim_order(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::kit_batch_b as b;
    let input = parse_in(zprog!("in_aftercare_claim_order"), &i)?;
    let order_id: uuid::Uuid = input["orderId"].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| hand_back("orderId"))?;
    let sid = ctx.scope.member.store_id;
    let Some(o) = query_opt_c(
        ctx,
        r#"select "order"."id", "order"."number", "order"."placed_at", "order"."status", "order"."imported_from", "order"."customer_id", "customer"."name", "order"."email", "order"."phone", "order"."total_paise", "address"."line1", "address"."line2", "address"."city", "address"."pincode", "order"."delivered_at", "order"."import_meta" from "order" left join "customer" on "customer"."id" = "order"."customer_id" left join "address" on "address"."id" = "order"."shipping_address_id" where ("order"."id" = $1 and "order"."store_id" = $2)"#,
        &[&order_id, &sid],
    )
    .await?
    else {
        return Ok(V::Null);
    };
    let placed: chrono::DateTime<chrono::Utc> = o.get(2);
    let delivered: Option<chrono::DateTime<chrono::Utc>> = o.get(14);
    // `coverStart`.
    let first = b::first_order_of(ctx, order_id).await?;
    let (start_id, start_delivered, start_placed) = if first == order_id {
        (order_id, delivered, placed)
    } else {
        match query_opt_c(ctx, r#"select "id", "delivered_at", "placed_at" from "order" where "order"."id" = $1"#, &[&first]).await? {
            Some(r) => (r.get(0), r.get(1), r.get(2)),
            None => (order_id, delivered, placed),
        }
    };
    let inherited = first != order_id;
    let start_delivered_at = b::delivered_at_for(ctx, start_id, start_delivered).await?;
    let (starts_at, start_from) = match start_delivered_at {
        Some(d) => (d, "delivered"),
        None => (start_placed, "ordered"),
    };
    let policy = b::return_policy(ctx).await?;
    let w = policy.get("warranty").cloned().unwrap_or(Value::Null);
    struct WRule {
        kind: String,
        brand: Option<String>,
        product: Option<uuid::Uuid>,
        collection: Option<uuid::Uuid>,
        length: Option<i32>,
        unit: Option<String>,
        ask_serial: bool,
    }
    let rules: Vec<WRule> = query_c(
        ctx,
        r#"select "kind", "brand", "product_id", "collection_id", "length", "unit", "ask_serial" from "warranty_rule" where "warranty_rule"."store_id" = $1 order by "warranty_rule"."created_at" asc, "warranty_rule"."id" asc"#,
        &[&sid],
    )
    .await?
    .iter()
    .map(|r| WRule { kind: r.get(0), brand: r.get(1), product: r.get(2), collection: r.get(3), length: r.get(4), unit: r.get(5), ask_serial: r.get(6) })
    .collect();
    let lines = b::line_views(ctx, order_id).await?;
    let mut returning: HashMap<uuid::Uuid, i64> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "return_request_line"."order_line_id", "return_request_line"."quantity" from "return_request_line" inner join "return_request" on "return_request"."id" = "return_request_line"."return_request_id" where ("return_request"."order_id" = $1 and "return_request"."kind" in ('return', 'exchange', 'warranty') and "return_request"."status" in ('requested', 'approved', 'in_transit', 'received', 'resolved') and ("return_request"."kind" not in ('warranty') or "return_request"."status" not in ('resolved') or "return_request"."resolution" in ('refund', 'store_credit', 'exchange')))"#,
        &[&order_id],
    )
    .await?
    {
        *returning.entry(r.get(0)).or_default() += r.get::<_, i32>(1) as i64;
    }
    let reached = if inherited { b::delivered_at_for(ctx, order_id, delivered).await? } else { None };
    let tz: Option<String> = query_opt_c(ctx, r#"select "timezone" from "store" where "store"."id" = $1"#, &[&sid]).await?.and_then(|r| r.get(0));
    let off = b::zone_offset(tz.as_deref().unwrap_or("")).ok_or_else(|| hand_back("a store time zone the copy cannot do day math in"))?;
    let mut product_ids: Vec<uuid::Uuid> = vec![];
    for l in &lines {
        if let Some(p) = vget_str(&l.v, "productId").and_then(|s| s.parse().ok()) {
            if !product_ids.contains(&p) {
                product_ids.push(p);
            }
        }
    }
    let brands: HashMap<uuid::Uuid, Option<String>> = if product_ids.is_empty() {
        HashMap::new()
    } else {
        query_c(ctx, r#"select "id", "vendor" from "product" where "product"."id" = any($1)"#, &[&product_ids]).await?.iter().map(|r| (r.get(0), r.get(1))).collect()
    };
    let mut collections: HashMap<uuid::Uuid, Vec<uuid::Uuid>> = HashMap::new();
    if rules.iter().any(|r| r.kind == "collection") && !product_ids.is_empty() {
        for r in query_c(
            ctx,
            r#"select "product_id", "collection_id" from "collection_product" where ("collection_product"."store_id" = $1 and "collection_product"."product_id" = any($2))"#,
            &[&sid, &product_ids],
        )
        .await?
        {
            collections.entry(r.get(0)).or_default().push(r.get(1));
        }
    }
    let imported_from: Option<String> = o.get(4);
    let imported = imported_from.is_some();
    let now = chrono::Utc::now();
    let term_of = |len: Option<i64>, unit: Option<&str>| match (len, unit) {
        (Some(l), Some(u)) if l > 0 && !u.is_empty() => Some((l, u.to_string())),
        _ => None,
    };
    let mut views = vec![];
    let mut any_open = false;
    for l in lines.iter().filter(|l| !l.gift) {
        let pid: Option<uuid::Uuid> = vget_str(&l.v, "productId").and_then(|s| s.parse().ok());
        let brand = pid.and_then(|p| brands.get(&p).cloned().flatten()).filter(|b| !b.is_empty());
        let key = brand.as_deref().map(|b| super::input::js_trim(b).to_lowercase()).filter(|b| !b.is_empty());
        let cols = pid.and_then(|p| collections.get(&p));
        let rule = rules
            .iter()
            .find(|r| r.kind == "product" && r.product.is_some() && r.product == pid)
            .or_else(|| rules.iter().find(|r| r.kind == "collection" && r.collection.is_some_and(|c| cols.is_some_and(|cs| cs.contains(&c)))))
            .or_else(|| key.as_ref().and_then(|k| rules.iter().find(|r| r.kind == "brand" && r.brand.as_deref().map(|x| super::input::js_trim(x).to_lowercase()).as_ref() == Some(k))));
        let (term, ask_serial, from) = match rule {
            Some(r) => (term_of(r.length.map(i64::from), r.unit.as_deref()), r.ask_serial, r.kind.clone()),
            None => (
                term_of(w.get("length").and_then(Value::as_i64), w.get("unit").and_then(Value::as_str)),
                w.get("askSerial").and_then(Value::as_bool).unwrap_or(false),
                "usual".to_string(),
            ),
        };
        let ends = match &term {
            Some((len, unit)) => Some(b::warranty_ends(starts_at, *len, unit, off).ok_or_else(|| hand_back("warranty end"))?),
            None => None,
        };
        let sent = if imported { l.quantity } else { l.fulfilled.min(l.quantity) };
        let covered = ends.is_some_and(|e| now.timestamp_millis() <= e.timestamp_millis());
        let claimable = (sent - returning.get(&l.id).copied().unwrap_or(0)).max(0);
        any_open |= covered && claimable > 0;
        let V::O(mut f) = l.v.clone() else { return Err(hand_back("line view")) };
        super::put(&mut f, "brand", V::from(brand));
        super::put(
            &mut f,
            "term",
            term.map(|(len, unit)| V::obj().set("length", len).set("unit", unit).build()).unwrap_or(V::Null),
        );
        super::put(&mut f, "termFrom", from);
        super::put(&mut f, "endsAt", ends.map(b::ms));
        super::put(&mut f, "covered", covered);
        super::put(&mut f, "askSerial", ask_serial);
        super::put(&mut f, "claimable", claimable);
        super::put(&mut f, "notSent", sent < 1);
        views.push(V::O(f));
    }
    let status: String = o.get(3);
    let live = status != "cancelled" && status != "draft";
    let arrived = if inherited { reached.is_some() } else { start_from == "delivered" };
    let imported_delivered = || -> R<bool> {
        let meta: Option<Value> = o.get(15);
        let Some(Value::Object(m)) = meta else { return Ok(false) };
        let statuses = match m.get("deliveryStatuses") {
            None | Some(Value::Null) => false,
            Some(Value::Array(a)) => a.iter().any(|x| x == "delivered"),
            Some(_) => return Err(hand_back("import deliveryStatuses not a list")),
        };
        let fulfilled = match m.get("fulfillmentStatus") {
            None | Some(Value::Null) => false,
            Some(Value::String(s)) if s.is_ascii() => s.to_lowercase() == "fulfilled",
            Some(_) => return Err(hand_back("import fulfillmentStatus")),
        };
        Ok(statuses || fulfilled)
    };
    let enabled = w.get("enabled").and_then(Value::as_bool).unwrap_or(false);
    let open = enabled && live && (arrived || (imported && imported_delivered()?)) && any_open;
    let order = V::obj()
        .set("id", super::cell(&o, 0))
        .set("number", super::cell(&o, 1))
        .set("placedAt", super::cell(&o, 2))
        .set("status", super::cell(&o, 3))
        .set("importedFrom", super::cell(&o, 4))
        .set("customerId", super::cell(&o, 5))
        .set("name", super::cell(&o, 6))
        .set("email", super::cell(&o, 7))
        .set("phone", super::cell(&o, 8))
        .set("totalPaise", super::cell(&o, 9))
        .set("line1", super::cell(&o, 10))
        .set("line2", super::cell(&o, 11))
        .set("city", super::cell(&o, 12))
        .set("pincode", super::cell(&o, 13))
        .build();
    Ok(V::obj()
        .set("order", order)
        .set("startsAt", b::ms(starts_at))
        .set("startFrom", start_from)
        .set("inherited", inherited)
        .set("open", open)
        .set("lines", V::A(views))
        .build())
}

fn vget_str<'a>(v: &'a V, k: &str) -> Option<&'a str> {
    match v {
        V::O(f) => f.iter().find(|(key, _)| key == k).and_then(|(_, x)| match x {
            V::S(s) => Some(s.as_str()),
            _ => None,
        }),
        _ => None,
    }
}

// ---- Online store › Customize › list bindings (core dynamic-sources/loop-service.ts) ------------

/// `themes.templates.loopValues` for collection-product loops; a content-type loop whose type the
/// storefront can see hands back (entries resolve references in TS).
pub async fn theme_loop_values(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_theme_loop_values"), &i)?;
    let key_re = regex::Regex::new(r"^[a-z][a-z0-9_]{0,63}$").expect("key");
    let handle_re = regex::Regex::new(r"^collection:(.+)\.products$").expect("source");
    let ok_handle = regex::Regex::new(r"^[a-z0-9][a-z0-9-]{0,199}$").expect("handle");
    let mut types: Vec<String> = vec![];
    let mut collections: Vec<(String, String, i64)> = vec![];
    for spec in input["loops"].as_array().into_iter().flatten() {
        let source = spec["source"].as_str().unwrap_or("");
        let limit = spec["limit"].as_i64().unwrap_or(50).clamp(1, 50);
        let key = format!("{source}#{limit}");
        if source.encode_utf16().count() > 260 {
            continue;
        }
        if let Some(t) = source.strip_prefix("metaobject:") {
            if key_re.is_match(t) && !types.iter().any(|x| x == t) {
                types.push(t.to_string());
            }
            continue;
        }
        if let Some(m) = handle_re.captures(source) {
            let h = &m[1];
            if ok_handle.is_match(h) {
                collections.push((key, h.to_string(), limit));
            }
        }
    }
    if !types.is_empty() {
        let visible = query_c(ctx, r#"select "type" from "metaobject_definition" where ("metaobject_definition"."type" = any($1) and "metaobject_definition"."storefront_access" = true)"#, &[&types]).await?;
        if !visible.is_empty() {
            return Err(hand_back("a content-type loop (entries resolve references in TS)"));
        }
    }
    let mut out = serde_json::Map::new();
    let mut handles: Vec<String> = vec![];
    for c in &collections {
        if !handles.contains(&c.1) {
            handles.push(c.1.clone());
        }
    }
    for handle in handles {
        let wanted: Vec<&(String, String, i64)> = collections.iter().filter(|c| c.1 == handle).collect();
        let most = wanted.iter().map(|c| c.2).max().unwrap_or(1);
        let rows = loop_collection_rows(ctx, &handle, most).await?;
        for c in wanted {
            out.insert(c.0.clone(), Value::Array(rows.iter().take(c.2 as usize).cloned().collect()));
        }
    }
    Ok(V::J(Value::Object(out)))
}

/// `previewCollectionProducts` + `productRow`.
async fn loop_collection_rows(ctx: &Ctx<'_>, handle: &str, limit: i64) -> R<Vec<Value>> {
    let sid = ctx.scope.member.store_id;
    let Some(found) = query_opt_c(ctx, r#"select "id" from "collection" where ("collection"."handle" = $1 and "collection"."store_id" = $2)"#, &[&handle, &sid]).await? else {
        return Ok(vec![]);
    };
    let cid: uuid::Uuid = found.get(0);
    let lim = limit.min(50);
    let rows = query_c(
        ctx,
        r#"select "product"."id", "product"."handle", "product"."title", "product"."vendor", "product"."product_type" from "collection_product" inner join "product" on "product"."id" = "collection_product"."product_id" where ("collection_product"."collection_id" = $1 and "product"."status" = 'active') order by "collection_product"."position" asc, "product"."title" asc, "product"."id" asc limit $2"#,
        &[&cid, &lim],
    )
    .await?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let prices: HashMap<uuid::Uuid, (Option<i32>, Option<i32>)> = query_c(
        ctx,
        r#"select "product_id", min("price_paise"), min("mrp_paise") from "variant" where ("variant"."product_id" = any($1) and "variant"."archived_at" is null and "variant"."hidden_on_store" = false) group by "variant"."product_id""#,
        &[&ids],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), (r.get(1), r.get(2))))
    .collect();
    let images = query_c(
        ctx,
        r#"select "product_media"."product_id", "media"."url", "media"."alt", "product_media"."position" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where "product_media"."product_id" = any($1) order by "product_media"."position" asc"#,
        &[&ids],
    )
    .await?;
    let mut out = vec![];
    for r in &rows {
        let pid: uuid::Uuid = r.get(0);
        let title: String = r.get(2);
        let handle: String = r.get(1);
        let mine: Vec<&tokio_postgres::Row> = images.iter().filter(|x| x.get::<_, uuid::Uuid>(0) == pid).collect();
        if mine.len() > 1
            && mine[0].get::<_, i32>(3) == mine[1].get::<_, i32>(3)
            && (mine[0].get::<_, String>(1) != mine[1].get::<_, String>(1) || mine[0].get::<_, Option<String>>(2) != mine[1].get::<_, Option<String>>(2))
        {
            return Err(hand_back("two pictures at the first position"));
        }
        let (price, mrp) = prices.get(&pid).copied().unwrap_or((None, None));
        let compare = match (price, mrp) {
            (Some(p), Some(m)) if m != 0 && m > p => Value::from(m),
            _ => Value::Null,
        };
        let featured = mine
            .first()
            .map(|x| serde_json::json!({ "url": x.get::<_, String>(1), "alt": x.get::<_, Option<String>>(2).unwrap_or_else(|| title.clone()) }))
            .unwrap_or(Value::Null);
        let f = |t: &str, v: Value| serde_json::json!({ "type": t, "value": v });
        let mut row = serde_json::Map::new();
        row.insert("title".into(), f("single_line_text", Value::String(title.clone())));
        row.insert("price".into(), f("money", price.map(Value::from).unwrap_or(Value::Null)));
        row.insert("compare_at_price".into(), f("money", compare));
        row.insert("vendor".into(), f("single_line_text", r.get::<_, Option<String>>(3).map(Value::String).unwrap_or(Value::Null)));
        row.insert("type".into(), f("single_line_text", r.get::<_, Option<String>>(4).map(Value::String).unwrap_or(Value::Null)));
        row.insert("featured_image".into(), f("file", featured));
        row.insert("url".into(), f("url", Value::String(format!("/products/{handle}"))));
        out.push(Value::Object(row));
    }
    Ok(out)
}

// ---- Online store › Customize › connected settings (core dynamic-sources/service.ts) ------------

const PRODUCT_SOURCE_FIELDS: [(&str, &str); 12] = [
    ("title", "single_line_text"),
    ("price", "money"),
    ("compare_at_price", "money"),
    ("vendor", "single_line_text"),
    ("type", "single_line_text"),
    ("category", "single_line_text"),
    ("description", "rich_text"),
    ("featured_image", "file"),
    ("images.1", "file"),
    ("images.2", "file"),
    ("images.3", "file"),
    ("url", "url"),
];
const COLLECTION_SOURCE_FIELDS: [(&str, &str); 4] = [("title", "single_line_text"), ("description", "rich_text"), ("image", "file"), ("url", "url")];
const SHOP_SOURCE_FIELDS: [(&str, &str); 5] = [("name", "single_line_text"), ("logo", "file"), ("email", "single_line_text"), ("phone", "single_line_text"), ("address", "multi_line_text")];

enum SourcePath {
    Fixed(&'static str, &'static str, &'static str),
    Metafield(&'static str),
    Metaobject(String),
}

/// `parseSourcePath`: (scope, field, type) for fixed fields.
fn parse_source_path(path: &str) -> Option<SourcePath> {
    if path.encode_utf16().count() > 300 {
        return None;
    }
    let key = regex::Regex::new(r"^[a-z][a-z0-9_]{0,63}$").expect("key");
    let handle = regex::Regex::new(r"^[a-z0-9][a-z0-9-]{0,199}$").expect("handle");
    let parts: Vec<&str> = path.split('.').collect();
    let (head, rest) = parts.split_first()?;
    let find = |table: &[(&'static str, &'static str)], f: &str| table.iter().find(|x| x.0 == f).copied();
    match *head {
        "product" | "collection" => {
            let scope: &'static str = if *head == "product" { "product" } else { "collection" };
            if rest.first() == Some(&"metafields") {
                return (rest.len() == 3 && key.is_match(rest[1]) && key.is_match(rest[2])).then_some(SourcePath::Metafield(scope));
            }
            let field = rest.join(".");
            let table: &[(&'static str, &'static str)] = if scope == "product" { &PRODUCT_SOURCE_FIELDS } else { &COLLECTION_SOURCE_FIELDS };
            find(table, &field).map(|(f, t)| SourcePath::Fixed(scope, f, t))
        }
        "shop" => find(&SHOP_SOURCE_FIELDS, &rest.join(".")).map(|(f, t)| SourcePath::Fixed("shop", f, t)),
        "metaobjects" => (rest.len() == 3 && key.is_match(rest[0]) && handle.is_match(rest[1]) && key.is_match(rest[2])).then(|| SourcePath::Metaobject(rest[0].to_string())),
        _ => None,
    }
}

/// `addressText`.
fn address_text(raw: &Value) -> Option<String> {
    let line = |keys: &[&str]| keys.iter().filter_map(|k| raw.get(*k).and_then(Value::as_str)).filter(|s| !super::input::js_trim(s).is_empty()).collect::<Vec<_>>().join(", ");
    let lines: Vec<String> = [line(&["line1"]), line(&["line2"]), line(&["city", "state", "pincode"])].into_iter().filter(|l| !l.is_empty()).collect();
    (!lines.is_empty()).then(|| lines.join("\n"))
}

/// `themes.templates.sourceValues`.
pub async fn theme_source_values(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_theme_source_values"), &i)?;
    let sid = ctx.scope.member.store_id;
    let uuid_of = |k: &str| -> R<Option<uuid::Uuid>> {
        match input.get(k) {
            Some(Value::String(s)) if !s.is_empty() => Ok(Some(s.parse().map_err(|_| hand_back(k.to_string()))?)),
            _ => Ok(None),
        }
    };
    let product_id = uuid_of("productId")?;
    let collection_id = uuid_of("collectionId")?;
    let paths: Vec<String> = input["paths"].as_array().into_iter().flatten().filter_map(|p| p.as_str().map(String::from)).collect();
    let parsed: Vec<(String, SourcePath)> = paths.iter().filter_map(|p| parse_source_path(p).map(|x| (p.clone(), x))).collect();
    let mut values = serde_json::Map::new();
    if parsed.is_empty() {
        return Ok(V::J(Value::Object(values)));
    }
    let fixed = |scope: &str| -> Vec<(&String, &'static str, &'static str)> {
        parsed.iter().filter_map(|(p, x)| match x { SourcePath::Fixed(s, f, t) if *s == scope => Some((p, *f, *t)), _ => None }).collect()
    };
    let wants_meta = |scope: &str| parsed.iter().any(|(_, x)| matches!(x, SourcePath::Metafield(s) if *s == scope));
    let set = |values: &mut serde_json::Map<String, Value>, list: &[(&String, &'static str, &'static str)], loaded: &serde_json::Map<String, Value>| {
        for (path, field, ty) in list {
            if let Some(v) = loaded.get(*field) {
                values.insert((*path).clone(), json!({ "type": ty, "value": v }));
            }
        }
    };
    let product_fields = fixed("product");
    if let Some(pid) = product_id {
        if wants_meta("product") {
            return Err(hand_back("product metafields (typed values in TS)"));
        }
        if !product_fields.is_empty() {
            let asked = |f: &str| product_fields.iter().any(|x| x.1 == f);
            let mut out = serde_json::Map::new();
            if let Some(r) = query_opt_c(
                ctx,
                r#"select "title", "vendor", "product_type", "description", "handle", "category_id", "sale_starts_at", "sale_ends_at" from "product" where ("product"."id" = $1 and "product"."store_id" = $2)"#,
                &[&pid, &sid],
            )
            .await?
            {
                let title: String = r.get(0);
                out.insert("title".into(), json!(title));
                out.insert("vendor".into(), json!(r.get::<_, Option<String>>(1)));
                out.insert("type".into(), json!(r.get::<_, Option<String>>(2)));
                out.insert("description".into(), r.get::<_, Option<Value>>(3).unwrap_or(Value::Null));
                out.insert("url".into(), json!(format!("/products/{}", r.get::<_, String>(4))));
                if asked("category") {
                    if r.get::<_, Option<String>>(5).is_some_and(|c| !c.is_empty()) {
                        return Err(hand_back("a product category (taxonomy names in TS)"));
                    }
                    out.insert("category".into(), Value::Null);
                }
                if asked("price") || asked("compare_at_price") {
                    let vs = query_c(
                        ctx,
                        r#"select "price_paise", "mrp_paise", "position" from "variant" where ("variant"."product_id" = $1 and "variant"."archived_at" is null and "variant"."hidden_on_store" = false) order by "variant"."position" asc"#,
                        &[&pid],
                    )
                    .await?;
                    let mut best: Option<(i32, Option<i32>, i32)> = None;
                    for v in &vs {
                        let Some(p) = v.get::<_, Option<i32>>(0) else { continue };
                        let pos: i32 = v.get(2);
                        let mrp: Option<i32> = v.get(1);
                        match best {
                            Some(b) if b.0 == p && b.2 == pos && b.1 != mrp => return Err(hand_back("two cheapest variants at one position")),
                            Some(b) if p >= b.0 => {}
                            _ => best = Some((p, mrp, pos)),
                        }
                    }
                    let now = chrono::Utc::now().timestamp_millis();
                    let starts: Option<chrono::DateTime<chrono::Utc>> = r.get(6);
                    let ends: Option<chrono::DateTime<chrono::Utc>> = r.get(7);
                    let on_sale = starts.is_none_or(|s| s.timestamp_millis() <= now) && ends.is_none_or(|e| e.timestamp_millis() > now);
                    out.insert("price".into(), best.map(|b| json!(b.0)).unwrap_or(Value::Null));
                    let compare = best.and_then(|b| b.1.filter(|m| *m != 0 && *m > b.0 && on_sale));
                    out.insert("compare_at_price".into(), compare.map(|m| json!(m)).unwrap_or(Value::Null));
                }
                if product_fields.iter().any(|x| x.1 == "featured_image" || x.1.starts_with("images.")) {
                    let imgs = query_c(
                        ctx,
                        r#"select "media"."url", "media"."alt", "product_media"."position" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where "product_media"."product_id" = $1 order by "product_media"."position" asc"#,
                        &[&pid],
                    )
                    .await?;
                    for w in imgs.iter().take(5).collect::<Vec<_>>().windows(2) {
                        if w[0].get::<_, i32>(2) == w[1].get::<_, i32>(2) && (w[0].get::<_, String>(0), w[0].get::<_, Option<String>>(1)) != (w[1].get::<_, String>(0), w[1].get::<_, Option<String>>(1)) {
                            return Err(hand_back("two pictures at one position"));
                        }
                    }
                    let image = |k: usize| imgs.get(k).map(|m| json!({ "url": m.get::<_, String>(0), "alt": m.get::<_, Option<String>>(1).unwrap_or_else(|| title.clone()) })).unwrap_or(Value::Null);
                    out.insert("featured_image".into(), image(0));
                    for k in 1..=3 {
                        out.insert(format!("images.{k}"), image(k));
                    }
                }
            }
            set(&mut values, &product_fields, &out);
        }
    }
    let collection_fields = fixed("collection");
    if let Some(cid) = collection_id {
        if !collection_fields.is_empty() {
            let mut out = serde_json::Map::new();
            if let Some(r) = query_opt_c(
                ctx,
                r#"select "collection"."handle", "collection"."title", "collection"."description", "media"."url", "media"."alt" from "collection" left join "media" on "media"."id" = "collection"."image_media_id" where ("collection"."id" = $1 and "collection"."store_id" = $2)"#,
                &[&cid, &sid],
            )
            .await?
            {
                let title: String = r.get(1);
                out.insert("title".into(), json!(title));
                out.insert("description".into(), r.get::<_, Option<Value>>(2).unwrap_or(Value::Null));
                out.insert("url".into(), json!(format!("/collections/{}", r.get::<_, String>(0))));
                let url: Option<String> = r.get(3);
                out.insert(
                    "image".into(),
                    url.filter(|u| !u.is_empty()).map(|u| json!({ "url": u, "alt": r.get::<_, Option<String>>(4).unwrap_or_else(|| title.clone()) })).unwrap_or(Value::Null),
                );
            }
            set(&mut values, &collection_fields, &out);
        }
        if wants_meta("collection") {
            return Err(hand_back("collection metafields (typed values in TS)"));
        }
    }
    let shop_fields = fixed("shop");
    if !shop_fields.is_empty() {
        if shop_fields.iter().any(|x| x.1 == "logo") {
            return Err(hand_back("the shop logo (live theme settings in TS)"));
        }
        let mut out = serde_json::Map::new();
        if let Some(r) = query_opt_c(ctx, r#"select "name", "contact_email", "contact_phone", "address" from "store" where "store"."id" = $1"#, &[&sid]).await? {
            out.insert("name".into(), json!(r.get::<_, String>(0)));
            out.insert("email".into(), json!(r.get::<_, Option<String>>(1)));
            out.insert("phone".into(), json!(r.get::<_, Option<String>>(2)));
            out.insert("address".into(), json!(address_text(&r.get::<_, Option<Value>>(3).unwrap_or(Value::Null))));
        }
        set(&mut values, &shop_fields, &out);
    }
    let types: Vec<String> = {
        let mut t: Vec<String> = vec![];
        for (_, x) in &parsed {
            if let SourcePath::Metaobject(ty) = x {
                if !t.contains(ty) {
                    t.push(ty.clone());
                }
            }
        }
        t
    };
    if !types.is_empty()
        && !query_c(ctx, r#"select "type" from "metaobject_definition" where ("metaobject_definition"."type" = any($1) and "metaobject_definition"."storefront_access" = true)"#, &[&types]).await?.is_empty()
    {
        return Err(hand_back("metaobject fields (entries resolve in TS)"));
    }
    Ok(V::J(Value::Object(values)))
}

// ---- Files and exports (kit 15 round 4) ----------------------------------------------------

/// `redirects.exportCsv`: every redirect as Shopify's two-column CSV, a byte order mark first.
pub async fn redirects_export_csv(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::heavy::heavy(ctx, "export").await?;
    let sid = ctx.scope.member.store_id;
    let rows = query_c(
        ctx,
        r#"select "path", "target" from "url_redirect" where "url_redirect"."store_id" = $1 order by "url_redirect"."path" asc limit 50000"#,
        &[&sid],
    )
    .await?;
    // `cell`: RFC 4180 quoting, nothing else escaped.
    let cell = |v: &str| if v.contains(['"', ',', '\r', '\n']) { format!("\"{}\"", v.replace('"', "\"\"")) } else { v.to_string() };
    let mut lines = vec!["Redirect from,Redirect to".to_string()];
    for r in &rows {
        lines.push(format!("{},{}", cell(&r.get::<_, String>(0)), cell(&r.get::<_, String>(1))));
    }
    Ok(V::file("redirects.csv", "text/csv;charset=utf-8", format!("\u{feff}{}", lines.join("\r\n")).into_bytes()))
}

/// `backInStock.signups.export`: every signup with whole contacts, oldest first.
pub async fn back_in_stock_export(ctx: &Ctx<'_>, i: In) -> R<V> {
    let _ = i;
    super::kit::require_app(ctx, "back-in-stock", "Install the Back in stock app first").await?;
    let sid = ctx.scope.member.store_id;
    let rows = query_c(
        ctx,
        // rust-api-ok: one store's signups (the plugin lists them all)
        r#"select "variant_id"::text, "email", "phone", "status", "created_at", "notified_at" from "back_in_stock_signup" where "back_in_stock_signup"."store_id" = $1 order by "back_in_stock_signup"."created_at" asc"#,
        &[&sid],
    )
    .await?;
    for w in rows.windows(2) {
        if w[0].get::<_, chrono::DateTime<chrono::Utc>>(4) == w[1].get::<_, chrono::DateTime<chrono::Utc>>(4) {
            return Err(hand_back("two signups at one moment"));
        }
    }
    let mut ids: Vec<String> = rows.iter().map(|r| r.get::<_, String>(0)).collect();
    ids.sort();
    ids.dedup();
    let mut labels: Vec<(String, String, Option<String>)> = vec![];
    if !ids.is_empty() {
        for r in query_c(
            ctx,
            r#"select "variant"."id"::text, "product"."title", "variant"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id"::text = any($1)"#,
            &[&ids],
        )
        .await?
        {
            let own: Option<String> = r.get::<_, Option<String>>(2).filter(|t| !t.is_empty() && t != "Default");
            labels.push((r.get(0), r.get(1), own));
        }
    }
    let out = rows
        .iter()
        .map(|r| {
            let vid: String = r.get(0);
            let info = labels.iter().find(|l| l.0 == vid);
            V::obj()
                .set("product", info.map(|l| l.1.clone()).unwrap_or_default())
                .set("variant", info.and_then(|l| l.2.clone()).unwrap_or_default())
                .set("email", r.get::<_, Option<String>>(1).unwrap_or_default())
                .set("phone", r.get::<_, Option<String>>(2).unwrap_or_default())
                .set("status", r.get::<_, String>(3))
                .set("createdAt", V::Date(r.get(4)))
                .set("notifiedAt", r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(5).map(V::Date).unwrap_or(V::Null))
                .build()
        })
        .collect();
    Ok(V::A(out))
}

/// `failStaleRuns` writes when a run is stuck: hand those reads back so TS marks them.
async fn import_runs_stale(ctx: &Ctx<'_>) -> R<()> {
    let n = super::kit::int(
        ctx,
        r#"select count(*)::int from "shopify_import_run" where ("shopify_import_run"."store_id" = $1 and "shopify_import_run"."status" = 'running' and ("shopify_import_run"."stop_requested_at" < now() - interval '50 seconds' or "shopify_import_run"."updated_at" < now() - interval '590 seconds'))"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    if n > 0 {
        return Err(hand_back("a stale import run: failStaleRuns writes (TS answers)"));
    }
    Ok(())
}

/// `shopifyImport.runs` (`listRuns`): the store's import runs, newest first, a page at a time.
pub async fn shopify_import_runs(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shopify_import_runs"), &i)?;
    let page = input["page"].as_i64().ok_or_else(|| hand_back("page"))?;
    let per = input["perPage"].as_i64().ok_or_else(|| hand_back("perPage"))?;
    super::kit::require_app(ctx, "shopify-import", "Install the Shopify importer first").await?;
    import_runs_stale(ctx).await?;
    let sid = ctx.scope.member.store_id;
    let total = super::kit::int(ctx, r#"select count(*)::int from "shopify_import_run" where "shopify_import_run"."store_id" = $1"#, &[&sid]).await?;
    let off = (page - 1) * per;
    // rust-api-ok: one page (perPage <= the router's PAGE_SIZE_MAX)
    let items = super::kit::rows(ctx, r#"select "id" as "id", "mode" as "mode", "resources" as "resources", "dry_run" as "dryRun", "status" as "status", "file_name" as "fileName", "progress" as "progress", "error" as "error", "created_by" as "createdBy", "stopped_by" as "stoppedBy", "created_at" as "createdAt", "finished_at" as "finishedAt" from "shopify_import_run" where "shopify_import_run"."store_id" = $1 order by "shopify_import_run"."created_at" desc, "shopify_import_run"."id" desc limit $2 offset $3"#, &[&sid, &per, &off]).await?;
    Ok(super::kit::page(items, total))
}

/// `shopifyImport.run` (`getRun`): the run with its problem counts, or null.
pub async fn shopify_import_run(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shopify_import_run"), &i)?;
    let run: Uuid = input["id"].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| hand_back("id"))?;
    super::kit::require_app(ctx, "shopify-import", "Install the Shopify importer first").await?;
    import_runs_stale(ctx).await?;
    let sid = ctx.scope.member.store_id;
    let row = super::kit::table_one(ctx, &super::tables::IMPORT_RUN, r#"where ("shopify_import_run"."id" = $1 and "shopify_import_run"."store_id" = $2)"#, &[&run, &sid]).await?;
    let V::O(mut o) = row else { return Ok(V::Null) };
    let counts = query_opt_c(
        ctx,
        r#"select count(*)::int, (count(distinct ("shopify_import_issue"."resource", "shopify_import_issue"."source_id")) filter (where "shopify_import_issue"."source_id" is not null))::int from "shopify_import_issue" where ("shopify_import_issue"."run_id" = $1 and "shopify_import_issue"."store_id" = $2)"#,
        &[&run, &sid],
    )
    .await?;
    let (n, retry) = counts.map(|r| (r.get::<_, i32>(0), r.get::<_, i32>(1))).unwrap_or((0, 0));
    o.push(("issueCount".into(), V::I(i64::from(n))));
    o.push(("retryable".into(), V::I(i64::from(retry))));
    Ok(V::O(o))
}

/// `toNavLinks` over stored menu items; data the copy is not sure of hands back.
fn preview_links(items: &Value) -> R<Vec<V>> {
    let list = match items {
        Value::Null => return Ok(vec![]),
        Value::Array(a) => a,
        _ => return Err(hand_back("menu items that are not a list")),
    };
    let mut out = vec![];
    for item in list {
        let Value::Object(o) = item else { return Err(hand_back("a menu item that is not an object")) };
        let kind = o.get("type").and_then(Value::as_str).ok_or_else(|| hand_back("menu item type"))?;
        if !["home", "search", "collections", "url", "product", "collection", "page", "blog", "article", "policy"].contains(&kind) {
            return Err(hand_back("unknown menu item type"));
        }
        let value = match o.get("value") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => Some(s.as_str()),
            _ => return Err(hand_back("menu item value")),
        };
        let Some(href) = item_path(kind, value) else { continue };
        let (Some(id), Some(title)) = (o.get("id"), o.get("title")) else { return Err(hand_back("menu item id or title")) };
        let children = match o.get("children") {
            None => vec![],
            Some(c) => preview_links(c)?,
        };
        let mut link = V::obj().set("id", V::J(id.clone())).set("label", V::J(title.clone())).set("href", href);
        if !children.is_empty() {
            link = link.set("children", V::A(children));
        }
        out.push(link.build());
    }
    Ok(out)
}

fn link_children(l: &V) -> Option<&Vec<V>> {
    let V::O(o) = l else { return None };
    o.iter().find(|(k, _)| k == "children").and_then(|(_, v)| if let V::A(a) = v { Some(a) } else { None })
}

fn link_field(l: &V, key: &str) -> V {
    let V::O(o) = l else { return V::Null };
    o.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone()).unwrap_or(V::Null)
}

/// `themes.templates.previewContext` (`themePreviewContext`): store name, header links, footer columns.
pub async fn theme_preview_context(ctx: &Ctx<'_>, i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let name: String = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&sid]).await?.and_then(|r| r.get::<_, Option<String>>(0)).unwrap_or_default();
    let settings = super::content::nav_settings(ctx, i).await?;
    let main = match link_field(&settings, "main") {
        V::S(s) => Some(s),
        _ => None,
    };
    let footer: Vec<String> = match link_field(&settings, "footer") {
        V::A(a) => a.into_iter().filter_map(|v| if let V::S(s) = v { Some(s) } else { None }).collect(),
        _ => vec![],
    };
    let menus = query_c(ctx, r#"select "id", "handle", "title", "items" from "navigation_menu" where "navigation_menu"."store_id" = $1"#, &[&sid]).await?;
    let mut by_handle: HashMap<String, &tokio_postgres::Row> = HashMap::new();
    for m in &menus {
        by_handle.insert(m.get(1), m);
    }
    let nav_links = match main.as_ref().and_then(|h| by_handle.get(h)) {
        Some(m) => preview_links(&m.get::<_, Option<Value>>(3).unwrap_or(Value::Null))?,
        None => vec![],
    };
    let mut columns = vec![];
    for handle in &footer {
        let Some(m) = by_handle.get(handle) else { continue };
        let menu_id = super::cell(m, 0);
        let menu_title = super::cell(m, 2);
        let links = preview_links(&m.get::<_, Option<Value>>(3).unwrap_or(Value::Null))?;
        let has_kids = |l: &V| link_children(l).is_some_and(|c| !c.is_empty());
        let grouped: Vec<&V> = links.iter().filter(|l| has_kids(l)).collect();
        if grouped.is_empty() {
            if !links.is_empty() {
                columns.push(V::obj().set("id", menu_id).set("heading", menu_title).set("links", V::A(links.clone())).build());
            }
            continue;
        }
        let loose: Vec<V> = links.iter().filter(|l| !has_kids(l)).cloned().collect();
        if !loose.is_empty() {
            columns.push(V::obj().set("id", menu_id).set("heading", menu_title).set("links", V::A(loose)).build());
        }
        for l in grouped {
            let kids: Vec<V> = link_children(l)
                .map(|c| c.iter().map(|k| V::obj().set("id", link_field(k, "id")).set("label", link_field(k, "label")).set("href", link_field(k, "href")).build()).collect())
                .unwrap_or_default();
            columns.push(V::obj().set("id", link_field(l, "id")).set("heading", link_field(l, "label")).set("links", V::A(kids)).build());
        }
    }
    Ok(V::obj().set("storeName", name).set("navLinks", V::A(nav_links)).set("footerColumns", V::A(columns)).build())
}

/// `themes.get` (`getTheme` + `presentOne`): the library card, or 404. `carryEmi`: a theme from
/// before the EMI embed gets it, on, from its old switches (cards `showEmi`, the product
/// template's `showEmiHint`).
pub async fn theme_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::kit_writes_content3 as c3;
    let input = parse_in(zprog!("in_theme_get"), &i)?;
    let id: Uuid = input["id"].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| hand_back("id"))?;
    let sid = ctx.scope.member.store_id;
    let cols = c3::THEME_COLS;
    // rust-api-ok: THEME_COLS is a fixed column list
    let row = query_opt_c(ctx, &format!(r#"select {cols} from "theme" where ("theme"."id" = $1 and "theme"."store_id" = $2)"#), &[&id, &sid])
        .await?
        .ok_or_else(|| super::kit::not_found("Theme not found"))?;
    let mut settings = c3::parse_theme(&row.get::<_, Option<Value>>(4).unwrap_or(Value::Null))?;
    // `settings.appEmbeds[EMI_EMBED]` is truthy for any object (the parsed embed is one).
    let has_embed = settings.get("appEmbeds").and_then(|e| e.get("emi-pay-later/Offers")).is_some_and(|e| !matches!(e, Value::Null | Value::Bool(false)));
    if !has_embed {
        let product = query_opt_c(ctx, r#"select "sections" from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."template" = 'product' and "theme_template"."suffix" = '')"#, &[&id]).await?;
        let sections: Option<Value> = product.and_then(|r| r.get(0));
        let hint = sections.as_ref().and_then(|s| s.get("content")).and_then(Value::as_array).is_some_and(|c| {
            c.iter().any(|s| s.get("type") == Some(&Value::String("MainProduct".into())) && s.get("props").and_then(|p| p.get("showEmiHint")) == Some(&Value::Bool(true)))
        });
        let on_cards = settings.get("cards").and_then(|c| c.get("showEmi")) == Some(&Value::Bool(true));
        if hint || on_cards {
            let embeds = settings.get_mut("appEmbeds").and_then(Value::as_object_mut).ok_or_else(|| hand_back("appEmbeds not an object"))?;
            embeds.insert("emi-pay-later/Offers".into(), json!({ "enabled": true, "settings": { "underPrice": hint, "onCards": on_cards } }));
        }
    }
    let facts = c3::facts_of(ctx, &id).await?;
    let secret = c3::secret_of(ctx)?;
    c3::card_with(&row, &facts, secret, &sid, Some(settings))
}

// ---- Settings writes (kit 15 round 7): deletes and small saves ------------------------------

use super::writes::{record_change, record_change_noted, returning_list, row_v, Note};

fn uuid_in(input: &Value, k: &str) -> R<Uuid> {
    input[k].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| hand_back(k.to_string()))
}

fn not_found_default() -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found"))
}

/// `discounts.delete` (`deleteDiscount`): a discount already used is turned off instead.
pub async fn s8_discount_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s8_discount_delete"), &i)?;
    let id = uuid_in(&input, "id")?;
    super::kit_writes_g::assert_not_managed(ctx, id).await?;
    let used = super::kit::int(ctx, r#"select count(*)::int from "discount_usage" where "discount_usage"."discount_id" = $1"#, &[&id]).await?;
    let out = if used > 0 {
        let n = super::exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&super::kit_writes_a::now(), &id]).await?;
        if n > 0 { V::obj().set("outcome", "disabled").build() } else { V::Null }
    } else {
        let gone = query_opt_c(ctx, r#"delete from "discount" where "discount"."id" = $1 returning "id""#, &[&id]).await?;
        if gone.is_some() { V::obj().set("outcome", "deleted").build() } else { V::Null }
    };
    record_change(ctx, "discounts.delete", &i, &out).await;
    Ok(out)
}

/// `markets.delete` (`deleteMarket`): never the primary one; a market with orders is turned off.
pub async fn s8_market_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s8_market_delete"), &i)?;
    let id = uuid_in(&input, "id")?;
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "name", "is_primary" from "market" where ("market"."id" = $1 and "market"."store_id" = $2)"#, &[&id, &sid])
        .await?
        .ok_or_else(|| super::kit_writes_i::market_error("MARKET_NOT_FOUND", "Market not found"))?;
    if row.get::<_, bool>(1) {
        let name: String = row.get(0);
        return Err(super::kit_writes_i::market_error("MARKET_INVALID", &format!("{name} is your primary market: it can't be deleted")));
    }
    let with_order = query_opt_c(ctx, r#"select "id" from "order" where "order"."market_id" = $1 limit 1"#, &[&id]).await?.is_some();
    let outcome = if with_order {
        super::exec_c(ctx, r#"update "market" set "enabled" = false, "updated_at" = $1 where "market"."id" = $2"#, &[&super::kit_writes_a::now(), &id]).await?;
        "disabled"
    } else {
        super::exec_c(ctx, r#"delete from "market" where "market"."id" = $1"#, &[&id]).await?;
        "deleted"
    };
    let out = V::obj().set("outcome", outcome).build();
    record_change(ctx, "markets.delete", &i, &out).await;
    Ok(out)
}

/// `shipping.zones.delete`: noted with the zone's fields; nothing logged when nothing went.
pub async fn s8_zone_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s8_zone_delete"), &i)?;
    let id = uuid_in(&input, "id")?;
    let before = super::kit_writes_h::zone_with_rates(ctx, id).await?;
    let deleted = query_opt_c(ctx, r#"delete from "shipping_zone" where "shipping_zone"."id" = $1 returning "id""#, &[&id]).await?.is_some();
    let out = V::obj().set("deleted", deleted).build();
    if deleted && !matches!(before, V::Null) {
        let label = match super::kit_writes_h::as_json(&before).get("name") {
            Some(Value::String(s)) => Some(s.clone()),
            _ => None,
        };
        let note = Note { before: super::kit_writes_h::zone_fields(&before), after: json!({}), label, resource_id: None };
        record_change_noted(ctx, "shipping.zones.delete", &i, &out, Some(note)).await;
    }
    Ok(out)
}

/// `shipping.profiles.delete` (`deleteShippingProfile`): never the General profile.
pub async fn s8_profile_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s8_profile_delete"), &i)?;
    let id = uuid_in(&input, "id")?;
    let deleted = query_opt_c(ctx, r#"delete from "shipping_profile" where ("shipping_profile"."id" = $1 and "shipping_profile"."is_default" = false) returning "id""#, &[&id]).await?.is_some();
    let out = V::obj().set("deleted", deleted).build();
    record_change(ctx, "shipping.profiles.delete", &i, &out).await;
    Ok(out)
}

/// `analytics.renameSavedReport`: the whole row back, or 404.
pub async fn s8_report_rename(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s8_report_rename"), &i)?;
    let id = uuid_in(&input, "id")?;
    let name = input["name"].as_str().ok_or_else(|| hand_back("name"))?;
    let name = super::input::js_trim(name).to_string();
    let cols = returning_list(ctx, "saved_report").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: the column list is built from the table
        &format!(r#"update "saved_report" set "name" = $1, "updated_at" = $2 where "saved_report"."id" = $3 returning {cols}"#),
        &[&name, &super::kit_writes_a::now(), &id],
    )
    .await?
    .ok_or_else(not_found_default)?;
    let out = row_v(&row);
    record_change(ctx, "analytics.renameSavedReport", &i, &out).await;
    Ok(out)
}

/// `analytics.deleteSavedReport`: gone (an unknown id is fine).
pub async fn s8_report_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s8_report_delete"), &i)?;
    let id = uuid_in(&input, "id")?;
    super::exec_c(ctx, r#"delete from "saved_report" where "saved_report"."id" = $1"#, &[&id]).await?;
    let out = crate::rpc::undefined();
    record_change(ctx, "analytics.deleteSavedReport", &i, &out).await;
    Ok(out)
}

/// `analytics.targets.setOnDashboard`: `{ id, onDashboard }`, or 404.
pub async fn s8_target_dashboard(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s8_target_dashboard"), &i)?;
    let id = uuid_in(&input, "id")?;
    let on = input["onDashboard"].as_bool().ok_or_else(|| hand_back("onDashboard"))?;
    let row = query_opt_c(ctx, r#"update "analytics_target" set "on_dashboard" = $1, "updated_at" = $2 where "analytics_target"."id" = $3 returning "id""#, &[&on, &super::kit_writes_a::now(), &id])
        .await?
        .ok_or_else(not_found_default)?;
    let out = V::obj().set("id", row.get::<_, Uuid>(0).to_string()).set("onDashboard", on).build();
    record_change(ctx, "analytics.targets.setOnDashboard", &i, &out).await;
    Ok(out)
}

/// `analytics.targets.delete`: `{ id }`, or 404.
pub async fn s8_target_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s8_target_delete"), &i)?;
    let id = uuid_in(&input, "id")?;
    let row = query_opt_c(ctx, r#"delete from "analytics_target" where "analytics_target"."id" = $1 returning "id""#, &[&id]).await?.ok_or_else(not_found_default)?;
    let out = V::obj().set("id", row.get::<_, Uuid>(0).to_string()).build();
    record_change(ctx, "analytics.targets.delete", &i, &out).await;
    Ok(out)
}

// ---- Round 11: the writes that needed more than plain DB writes ------------------------------

/// `checkedQuery`: the text through the same parser `analytics.query` runs, trimmed; a problem
/// is BAD_REQUEST with its line.
fn checked_query(source: &str) -> R<String> {
    match super::analytics_query::query_problem(source).map_err(hand_back)? {
        None => Ok(super::input::js_trim(source).to_string()),
        Some((line, message)) => Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("The query has a problem on line {line}: {message}")))),
    }
}

/// `findReport(slug)?.available`.
fn report_available(slug: &str) -> bool {
    super::reports::REPORTS
        .as_array()
        .and_then(|l| l.iter().find(|r| r.get("slug").and_then(Value::as_str) == Some(slug)))
        .and_then(|r| r.get("available"))
        .and_then(Value::as_bool)
        == Some(true)
}

/// `analytics.saveReport`: a catalogue report, or a custom query checked by the parser. An AI
/// answer's snapshot (`reportSlug` 'answer') hands back: its JSON text is JS's own stringify.
pub async fn s9_save_report(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s9_save_report"), &i)?;
    let slug = input["reportSlug"].as_str().ok_or_else(|| hand_back("reportSlug"))?.to_string();
    let name = super::input::js_trim(input["name"].as_str().ok_or_else(|| hand_back("name"))?).to_string();
    let query: Option<String> = match slug.as_str() {
        "answer" => return Err(hand_back("saveReport: an AI answer snapshot (TS stringifies it)")),
        "query" => Some(checked_query(input.get("query").and_then(Value::as_str).unwrap_or(""))?),
        s if report_available(s) => None,
        _ => return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "That report is not available."))),
    };
    let range = input.get("range").cloned().ok_or_else(|| hand_back("range"))?;
    let cols = returning_list(ctx, "saved_report").await?;
    let row = super::query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
        &format!(r#"insert into "saved_report" ("id", "store_id", "name", "report_slug", "range", "query", "created_by") values ({}, $1, $2, $3, $4::jsonb, $5, $6) returning {cols}"#, super::writes::NEW_ID_SQL),
        &[&ctx.scope.member.store_id, &name, &slug, &range, &query, &ctx.session.user_id],
    )
    .await?;
    let out = row_v(&row);
    record_change(ctx, "analytics.saveReport", &i, &out).await;
    Ok(out)
}

/// `analytics.updateSavedQuery`: a saved custom query's text, name and range; 404 for any other.
pub async fn s9_update_query(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s9_update_query"), &i)?;
    let id = uuid_in(&input, "id")?;
    let query = checked_query(input["query"].as_str().ok_or_else(|| hand_back("query"))?)?;
    let name = super::input::js_trim(input["name"].as_str().ok_or_else(|| hand_back("name"))?).to_string();
    let range = input.get("range").cloned().ok_or_else(|| hand_back("range"))?;
    let cols = returning_list(ctx, "saved_report").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: the column list is built from the table
        &format!(r#"update "saved_report" set "name" = $1, "query" = $2, "range" = $3::jsonb, "updated_at" = $4 where ("saved_report"."id" = $5 and "saved_report"."report_slug" = 'query') returning {cols}"#),
        &[&name, &query, &range, &super::kit_writes_a::now(), &id],
    )
    .await?
    .ok_or_else(not_found_default)?;
    let out = row_v(&row);
    record_change(ctx, "analytics.updateSavedQuery", &i, &out).await;
    Ok(out)
}

/// `checked(input)` for a target: the period in order; the value as JS's `String(n)`.
fn target_fields(input: &Value) -> R<(String, String, String, String, String, bool)> {
    let start = input["period"]["start"].as_str().ok_or_else(|| hand_back("period.start"))?.to_string();
    let end = input["period"]["end"].as_str().ok_or_else(|| hand_back("period.end"))?.to_string();
    if start > end {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "The time period ends before it starts.")));
    }
    let value = match &input["targetValue"] {
        Value::Number(n) if n.is_i64() || n.is_u64() => n.to_string(),
        Value::Number(n) => {
            let f = n.as_f64().unwrap_or(f64::NAN);
            // JS prints big and tiny numbers with an exponent; Rust would not.
            if !f.is_finite() || f.abs() >= 1e21 || (f != 0.0 && f.abs() < 1e-6) {
                return Err(hand_back("targetValue: JS prints it with an exponent"));
            }
            n.to_string()
        }
        _ => return Err(hand_back("targetValue")),
    };
    let name = super::input::js_trim(input["name"].as_str().ok_or_else(|| hand_back("name"))?).to_string();
    let metric = input["metric"].as_str().ok_or_else(|| hand_back("metric"))?.to_string();
    let on = input["onDashboard"].as_bool().ok_or_else(|| hand_back("onDashboard"))?;
    Ok((name, metric, value, start, end, on))
}

/// `one(tx, id)`: the target from `listTargets`, with its progress; NOT_FOUND when gone.
async fn target_view(ctx: &Ctx<'_>, id: &Uuid) -> R<V> {
    let want = id.to_string();
    match super::targets::list(ctx, In::new(json!({}))).await? {
        V::A(list) => list
            .into_iter()
            .find(|t| matches!(t, V::O(f) if f.iter().any(|(k, v)| k == "id" && matches!(v, V::S(s) if *s == want))))
            .ok_or_else(not_found_default),
        _ => Err(hand_back("targets list not a list")),
    }
}

/// `analytics.targets.create`: saved, answered with its progress.
pub async fn s9_target_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s9_target_create"), &i)?;
    let (name, metric, value, start, end, on) = target_fields(&input)?;
    let id: Uuid = super::query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "analytics_target" ("id", "store_id", "name", "metric", "target_value", "period_start", "period_end", "on_dashboard", "created_by") values ({}, $1, $2, $3, $4::text::numeric, $5::text::date, $6::text::date, $7, $8) returning "id""#, super::writes::NEW_ID_SQL),
        &[&ctx.scope.member.store_id, &name, &metric, &value, &start, &end, &on, &ctx.session.user_id],
    )
    .await?
    .get(0);
    let out = target_view(ctx, &id).await?;
    record_change(ctx, "analytics.targets.create", &i, &out).await;
    Ok(out)
}

/// `analytics.targets.update`: the edited target over the old one; 404 when gone.
pub async fn s9_target_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s9_target_update"), &i)?;
    let id = uuid_in(&input, "id")?;
    let (name, metric, value, start, end, on) = target_fields(&input)?;
    let row = query_opt_c(
        ctx,
        r#"update "analytics_target" set "name" = $1, "metric" = $2, "target_value" = $3::text::numeric, "period_start" = $4::text::date, "period_end" = $5::text::date, "on_dashboard" = $6, "updated_at" = $7 where "analytics_target"."id" = $8 returning "id""#,
        &[&name, &metric, &value, &start, &end, &on, &super::kit_writes_a::now(), &id],
    )
    .await?
    .ok_or_else(not_found_default)?;
    let out = target_view(ctx, &row.get(0)).await?;
    record_change(ctx, "analytics.targets.update", &i, &out).await;
    Ok(out)
}

/// `monthPeriod(day)`: the calendar month around an ISO day.
fn month_period(day: chrono::NaiveDate) -> (chrono::NaiveDate, chrono::NaiveDate) {
    use chrono::Datelike;
    let start = day.with_day(1).expect("first of month");
    let next = if start.month() == 12 { chrono::NaiveDate::from_ymd_opt(start.year() + 1, 1, 1) } else { chrono::NaiveDate::from_ymd_opt(start.year(), start.month() + 1, 1) };
    (start, next.expect("next month").pred_opt().expect("last day"))
}

/// A JS number as the wire prints it: whole numbers as integers.
fn js_num(f: f64) -> V {
    if f.is_finite() && f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0 { V::I(f as i64) } else { V::F(f) }
}

/// `metricsOver`: each metric's value through the dashboard's own reader.
async fn metrics_over(ctx: &Ctx<'_>, from: &str, to: &str) -> R<Vec<(String, V)>> {
    let read = super::home_analytics::analytics(ctx, In::new(json!({ "from": from, "to": to, "compare": "none" }))).await?;
    let metrics = match &read {
        V::O(f) => f.iter().find(|(k, _)| k == "metrics").map(|(_, v)| v),
        _ => None,
    };
    let Some(V::O(ms)) = metrics else { return Err(hand_back("home analytics: no metrics")) };
    Ok(ms
        .iter()
        .map(|(m, f)| {
            let v = match f {
                V::O(x) => x.iter().find(|(k, _)| k == "value").map(|(_, v)| v.clone()).unwrap_or(V::Null),
                _ => V::Null,
            };
            (m.clone(), v)
        })
        .collect())
}

fn metric_of(ms: &[(String, V)], k: &str) -> R<(V, f64)> {
    match ms.iter().find(|(m, _)| m == k).map(|(_, v)| v) {
        None | Some(V::Null) => Ok((V::I(0), 0.0)),
        Some(v @ V::I(n)) => Ok((v.clone(), *n as f64)),
        Some(v @ V::F(f)) => Ok((v.clone(), *f)),
        Some(_) => Err(hand_back(format!("metric {k} not a number"))),
    }
}

/// `analytics.targets.suggestions` (`suggestTargets`): this month's targets from last month and
/// the last three: gross and orders 10% up, AOV at the three-month average, conversion as last
/// month's. A metric with nothing to start from is left out.
pub async fn s9_target_suggestions(ctx: &Ctx<'_>, i: In) -> R<V> {
    let today = chrono::Utc::now().with_timezone(&super::home::ist()).date_naive();
    let (start, end) = month_period(today);
    let (last_start, last_end) = month_period(start.pred_opt().expect("day before"));
    let (prev_start, _) = month_period(last_start.pred_opt().expect("day before"));
    let (three_start, _) = month_period(prev_start.pred_opt().expect("day before"));
    let d = |x: chrono::NaiveDate| x.format("%Y-%m-%d").to_string();
    let last = metrics_over(ctx, &d(last_start), &d(last_end)).await?;
    let three = metrics_over(ctx, &d(three_start), &d(last_end)).await?;
    let period = V::obj().set("start", d(start)).set("end", d(end)).build();
    let money_up = |p: f64| (p / 10_000.0).ceil() * 10_000.0;
    let mut out = Vec::new();
    let mut add = |metric: &str, base: (V, f64), target: (V, f64), basis: &str| {
        if base.1 > 0.0 && target.1 > 0.0 {
            out.push(V::obj().set("metric", metric).set("base", base.0).set("targetValue", target.0).set("basis", basis).set("period", period.clone()).build());
        }
    };
    let gross = metric_of(&last, "gross")?;
    let g = money_up(gross.1 * 1.1);
    add("gross", gross, (js_num(g), g), "lastMonthPlus10");
    let orders = metric_of(&last, "orders")?;
    let o = (orders.1 * 1.1).ceil();
    add("orders", orders, (js_num(o), o), "lastMonthPlus10");
    let aov = metric_of(&three, "aov")?;
    let a = money_up(aov.1);
    add("aov", aov, (js_num(a), a), "threeMonthAverage");
    let conversion = metric_of(&last, "conversion")?;
    add("conversion", conversion.clone(), conversion, "lastMonth");
    let out = V::A(out);
    // Not a read path in the action catalogue, so TS's activity middleware notes it.
    record_change(ctx, "analytics.targets.suggestions", &i, &out).await;
    Ok(out)
}

/// `markets.suggestions` (`suggestedMarketCountries`): the two countries with the most carts in
/// the last 90 days that no market sells to yet, upper case.
pub async fn s9_market_suggestions(ctx: &Ctx<'_>, i: In) -> R<V> {
    let since = chrono::Utc::now() - chrono::Duration::milliseconds(90 * 86_400_000);
    let rows = query_c(
        ctx,
        r#"select "country_code", count(*)::int from "cart" where ("cart"."store_id" = $1 and "cart"."created_at" >= $2 and "cart"."country_code" is not null and "cart"."country_code" not in (select "country_code" from "market_region" where "market_region"."store_id" = $1)) group by "cart"."country_code" order by count(*) desc limit 2"#,
        &[&ctx.scope.member.store_id, &since],
    )
    .await?;
    let out = V::A(
        rows.iter()
            .filter_map(|r| r.get::<_, Option<String>>(0))
            .filter(|c| c.len() == 2 && c.chars().all(|x| x.is_ascii_alphabetic()))
            .map(|c| V::S(c.to_ascii_uppercase()))
            .collect(),
    );
    // Not a read path in the action catalogue, so TS's activity middleware notes it.
    record_change(ctx, "markets.suggestions", &i, &out).await;
    Ok(out)
}

/// `shipping.packages.delete` (`deletePackage`): every variant in it moves to `moveTo` (the main
/// package when left out); the main package itself is refused.
pub async fn s9_package_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::kit_writes_h as h;
    let input = parse_in(zprog!("in_s9_package_delete"), &i)?;
    let id = input["id"].as_str().ok_or_else(|| hand_back("id"))?.to_string();
    let (_, boxes) = h::boxes_locked(ctx).await?;
    let main = boxes.iter().find(|b| b.get("isDefault").and_then(Value::as_bool) == Some(true)).or(boxes.first()).cloned();
    let gone = boxes.iter().find(|b| h::box_id(b) == id).cloned();
    let (Some(gone), Some(main)) = (gone, main) else { return Err(h::pkg_not_found()) };
    if h::box_id(&gone) == h::box_id(&main) {
        return Err(h::pkg_refused("This is your main package. Make another one main, then delete it."));
    }
    let next: Vec<Value> = boxes.iter().filter(|b| h::box_id(b) != id).cloned().collect();
    let to_id = input.get("moveTo").and_then(Value::as_str).unwrap_or(h::box_id(&main)).to_string();
    let Some(target) = next.iter().find(|b| h::box_id(b) == to_id).cloned() else { return Err(h::pkg_not_found()) };
    h::save_boxes(ctx, &next).await?;
    let moved = query_c(
        ctx,
        r#"update "variant" set "box_preset_id" = $1, "updated_at" = $2 where ("variant"."store_id" = $3 and "variant"."box_preset_id" = $4) returning "product_id""#,
        &[&to_id, &super::kit_writes_a::now(), &ctx.scope.member.store_id, &id],
    )
    .await?;
    let mut products: Vec<String> = Vec::new();
    for r in &moved {
        let p = r.get::<_, Uuid>(0).to_string();
        if !products.contains(&p) {
            products.push(p);
        }
    }
    super::kit_writes_c::note_products(ctx, &products).await?;
    let out = V::obj().set("products", products.len() as i64).build();
    let mut before = h::said(&gone);
    if let Some(o) = before.as_object_mut() {
        o.insert("productsMovedTo".into(), Value::Null);
    }
    let after = if products.is_empty() { json!({}) } else { json!({ "productsMovedTo": target.get("name") }) };
    let note = Note { before, after, label: gone.get("name").and_then(Value::as_str).map(str::to_string), resource_id: Some(id) };
    record_change_noted(ctx, "shipping.packages.delete", &i, &out, Some(note)).await;
    Ok(out)
}

/// `store.updateGeneral`: the store's details; a GSTIN only when it matches the default
/// registration (a first GSTIN saved here hands back: `addRegistration` and its error codes).
pub async fn s9_store_general(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_s9_store_general"), &i)?;
    let empty = |v: &str| if v.is_empty() { None } else { Some(v.to_string()) };
    let text = |k: &str| input.get(k).and_then(Value::as_str).map(str::to_string);
    let name = text("name").ok_or_else(|| hand_back("name"))?;
    let email = empty(&text("contactEmail").ok_or_else(|| hand_back("contactEmail"))?);
    let phone = empty(&text("contactPhone").ok_or_else(|| hand_back("contactPhone"))?);
    let timezone = text("timezone").ok_or_else(|| hand_back("timezone"))?;
    let address = input.get("address").cloned().ok_or_else(|| hand_back("address"))?;
    let mut sets = vec![r#""name" = $1"#.to_string(), r#""contact_email" = $2"#.into(), r#""contact_phone" = $3"#.into(), r#""address" = $4::jsonb"#.into(), r#""timezone" = $5"#.into()];
    let mut extra: Vec<Option<String>> = Vec::new();
    if let Some(g) = input.get("gstin") {
        let g = g.as_str().ok_or_else(|| hand_back("gstin"))?;
        let value = g.trim().to_uppercase();
        match super::kit_writes_h::default_registration_gstin(ctx).await? {
            Some(current) if current == value => {}
            Some(_) => {
                return Err(Out::Err(
                    RpcError::new("BAD_REQUEST", 400, "Your GST numbers are managed in Settings › Taxes & GST › GST numbers. Change them there.").with_data(json!({ "code": "MANAGED_ELSEWHERE" })),
                ))
            }
            None if value.is_empty() => {}
            None => return Err(hand_back("updateGeneral: a first GSTIN (addRegistration)")),
        }
        extra.push(empty(g));
        sets.push(format!(r#""gstin" = ${}"#, 5 + extra.len()));
    }
    let rate: Option<i32> = match input.get("gstRatePercent") {
        None => None,
        Some(v) => Some((v.as_f64().ok_or_else(|| hand_back("gstRatePercent"))? + 0.5).floor() as i32),
    };
    if let Some(m) = input.get("moneyFormat") {
        extra.push(empty(m.as_str().ok_or_else(|| hand_back("moneyFormat"))?));
        sets.push(format!(r#""money_format" = ${}"#, 5 + extra.len()));
    }
    let store_id = ctx.scope.member.store_id;
    let mut params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = vec![&name, &email, &phone, &address, &timezone];
    for e in &extra {
        params.push(e);
    }
    if let Some(r) = rate.as_ref() {
        params.push(r);
        sets.push(format!(r#""gst_rate_percent" = ${}"#, params.len()));
    }
    params.push(&store_id);
    // rust-api-ok: fixed column names; every value is a bound parameter
    let sql = format!(r#"update "store" set {} where "store"."id" = ${} returning "id""#, sets.join(", "), params.len());
    let found = query_opt_c(ctx, &sql, &params).await?.is_some();
    let out = if found { super::store_reads::general(ctx, In::new(json!({}))).await? } else { V::Null };
    record_change(ctx, "store.updateGeneral", &i, &out).await;
    Ok(out)
}

/// `store.updateTheme`: the live theme's settings (its own packs kept), answered with them.
/// A store with no live theme yet hands back (`ensureMainTheme` creates one).
pub async fn s9_store_theme(ctx: &Ctx<'_>, i: In) -> R<V> {
    let mut settings = parse_in(zprog!("in_s9_store_theme"), &i)?;
    let Some(live) = query_opt_c(ctx, r#"select "id", "settings" from "theme" where "theme"."role" = 'main'"#, &[]).await? else {
        return Err(hand_back("updateTheme: no live theme (ensureMainTheme creates one)"));
    };
    let id: Uuid = live.get(0);
    let raw: Value = live.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
    let own = raw.as_object().and_then(|o| o.get("themePacks")).and_then(Value::as_array).map(|l| {
        let mut out: Vec<Value> = Vec::new();
        for x in l.iter().filter(|x| matches!(x.as_str(), Some("zero-drift" | "blocks"))) {
            if !out.contains(x) {
                out.push(x.clone());
            }
        }
        out
    });
    let preset = settings.get("preset").cloned();
    if let Some(list) = own {
        let Some(o) = settings.as_object_mut() else { return Err(hand_back("theme settings not an object")) };
        o.insert("themePacks".into(), Value::Array(list));
    }
    let saved: Value = match preset {
        None => query_one_c_settings(ctx, r#"update "theme" set "settings" = $1, "updated_at" = $2 where "theme"."id" = $3 returning "settings""#, &[&settings, &super::kit_writes_a::now(), &id]).await?,
        Some(Value::String(p)) => query_one_c_settings(ctx, r#"update "theme" set "settings" = $1, "preset" = $2, "updated_at" = $3 where "theme"."id" = $4 returning "settings""#, &[&settings, &p, &super::kit_writes_a::now(), &id]).await?,
        Some(_) => return Err(hand_back("theme preset not text")),
    };
    let out = V::J(super::kit_writes_content3::parse_theme(&saved)?);
    record_change(ctx, "store.updateTheme", &i, &out).await;
    Ok(out)
}

async fn query_one_c_settings(ctx: &Ctx<'_>, sql: &str, params: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> R<Value> {
    Ok(super::query_one_c(ctx, sql, params).await?.get::<_, Option<Value>>(0).unwrap_or(Value::Null))
}

// ---- Notification and courier settings (`prepareProviderSettings`) ---------------------------

const DESTINATION_KEYS: [&str; 5] = ["baseUrl", "endpoint", "host", "accountId", "bucket"];

fn is_masked(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| s.starts_with("••••"))
}

fn is_encrypted(v: &str) -> bool {
    v.starts_with("v1.") || v.starts_with("v2.")
}

/// `mergeMaskedSecrets(stored, raw)`: a masked value keeps the stored one; refused (the field
/// named) when a destination field moves while a stored secret is kept.
fn merge_masked(stored: &serde_json::Map<String, Value>, raw: &serde_json::Map<String, Value>) -> Result<serde_json::Map<String, Value>, String> {
    let truthy = |k: &str| stored.get(k).and_then(Value::as_str).is_some_and(|s| !s.is_empty());
    if raw.iter().any(|(k, v)| is_masked(Some(v)) && truthy(k)) {
        let mut keys: Vec<&String> = raw.keys().collect();
        for k in stored.keys() {
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
        for key in keys {
            if !DESTINATION_KEYS.contains(&key.as_str()) || is_masked(raw.get(key)) {
                continue;
            }
            let before = super::input::js_trim(stored.get(key).and_then(Value::as_str).unwrap_or("")).to_string();
            let after = match raw.get(key) {
                Some(v) => super::input::js_trim(v.as_str().unwrap_or("")).to_string(),
                None => before.clone(),
            };
            if before != after {
                return Err(key.clone());
            }
        }
    }
    Ok(raw.iter().map(|(k, v)| (k.clone(), if is_masked(Some(v)) && truthy(k) { stored[k].clone() } else { v.clone() })).collect())
}

/// `isValidPincode` on ASCII text.
fn pincode_valid(v: &str) -> bool {
    let c: String = v.chars().filter(|ch| !ch.is_ascii_whitespace() && *ch != '-').collect();
    c.len() == 6 && c.bytes().all(|b| b.is_ascii_digit()) && !c.starts_with('0')
}

/// `courierBaseUrlProblem(raw, domains)`.
fn base_url_problem(raw: &str, domains: &[&str]) -> Option<String> {
    let value = raw.trim();
    if value.is_empty() {
        return None;
    }
    let Ok(url) = url::Url::parse(value) else { return Some("base URL is not a valid address".into()) };
    if url.scheme() != "https" {
        return Some("base URL must start with https://".into());
    }
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return Some("base URL must not carry a port or login".into());
    }
    let host = url.host_str().unwrap_or("").to_lowercase();
    if domains.iter().any(|d| host == *d || host.ends_with(&format!(".{d}"))) {
        None
    } else {
        Some(format!("base URL must be on {}", domains.join(" or ")))
    }
}

/// Each factory's `validateConfig(raw)` errors, for the providers of these two registries. A
/// config with non-ASCII text, or a check only TS can make, hands back.
pub(super) fn provider_errors(id: &str, r: &serde_json::Map<String, Value>) -> R<Vec<String>> {
    // Payment factories keep their own text rules (pay_core.rs): a Connect Razorpay config is judged after the token call.
    if matches!(id, "cod" | "manual" | "razorpay" | "razorpay_upi" | "cashfree" | "decentro" | "snapmint" | "velocity") {
        return super::pay_core::payment_errors(id, r);
    }
    if r.values().any(|v| !v.as_str().is_some_and(str::is_ascii)) {
        return Err(hand_back("provider config: non-ASCII or non-text value"));
    }
    let raw = |k: &str| r.get(k).and_then(Value::as_str);
    let t = |k: &str| raw(k).unwrap_or("").trim().to_string();
    let blank = |k: &str| t(k).is_empty();
    let re = |p: &str, s: &str| regex::Regex::new(p).expect("validator regex").is_match(s);
    let email = |s: &str| re(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", s);
    let mut e: Vec<String> = Vec::new();
    let need = |e: &mut Vec<String>, cond: bool, msg: &str| {
        if cond {
            e.push(msg.to_string());
        }
    };
    let origin = |e: &mut Vec<String>| {
        if !pincode_valid(&t("originPincode")) {
            e.push("origin PIN code must be 6 digits".into());
        }
    };
    let iec = |e: &mut Vec<String>| {
        let v = t("iec");
        if !v.is_empty() && !re(r"^[A-Za-z0-9]{10}$", &v) {
            e.push("IEC must be 10 letters or digits".into());
        }
    };
    let gstin = |e: &mut Vec<String>| {
        let v = t("sellerGstin").to_uppercase();
        if !v.is_empty() && !re(r"^[0-9A-Z]{15}$", &v) {
            e.push("GSTIN must be 15 characters".into());
        }
    };
    let base = |e: &mut Vec<String>, d: &[&str]| {
        if let Some(p) = base_url_problem(raw("baseUrl").unwrap_or(""), d) {
            e.push(p);
        }
    };
    match id {
        "log" | "log-sms" | "fake" => {}
        "ses" => {
            need(&mut e, raw("region").unwrap_or("").is_empty(), "region is required");
            need(&mut e, raw("accessKeyId").unwrap_or("").is_empty(), "access key ID is required");
            need(&mut e, raw("secretAccessKey").unwrap_or("").is_empty(), "secret access key is required");
            need(&mut e, !email(raw("fromEmail").unwrap_or("")), "from address must be an email");
            let set = t("configurationSetName");
            let arn = t("eventsTopicArn");
            need(&mut e, !set.is_empty() && !re(r"^[A-Za-z0-9_-]{1,64}$", &set), "configuration set: letters, digits, _ and - only");
            need(&mut e, !arn.is_empty() && !re(r"^arn:aws:sns:[a-z]{2}(-[a-z]+)+-\d:\d{12}:[A-Za-z0-9_-]{1,256}$", &arn), "SNS topic ARN should look like arn:aws:sns:ap-south-1:123456789012:ses-events");
            need(&mut e, !arn.is_empty() && set.is_empty(), "the SNS topic needs the configuration set that publishes to it");
        }
        "whatsapp" => {
            need(&mut e, !re(r"^\d+$", raw("phoneNumberId").unwrap_or("")), "phone number ID should be numeric");
            need(&mut e, raw("accessToken").unwrap_or("").is_empty(), "access token is required");
        }
        "delhivery" => {
            need(&mut e, blank("apiToken"), "API token is required");
            need(&mut e, blank("clientName"), "client name is required");
            need(&mut e, blank("pickupLocationName"), "pickup location name is required");
            origin(&mut e);
            base(&mut e, &["delhivery.com"]);
        }
        "shiprocket" => {
            need(&mut e, !email(&t("email")), "a valid API user email is required");
            need(&mut e, blank("password"), "password is required");
            need(&mut e, blank("pickupLocationName"), "pickup location nickname is required");
            origin(&mut e);
            base(&mut e, &["shiprocket.in"]);
        }
        "rapidshyp" => {
            need(&mut e, blank("apiKey"), "API key is required");
            need(&mut e, blank("storeName"), "store name is required");
            need(&mut e, blank("pickupAddressName"), "pickup location nickname is required");
            origin(&mut e);
            base(&mut e, &["rapidshyp.com"]);
        }
        "shipway" => {
            let digits = |k: &str| re(r"^\d+$", &t(k));
            need(&mut e, !re(r"^\S+@\S+\.\S+$", &t("email")), "a valid Shipway email is required");
            need(&mut e, blank("licenseKey"), "License Key is required");
            need(&mut e, !digits("warehouseId"), "pickup warehouse ID must be a number");
            need(&mut e, !blank("returnWarehouseId") && !digits("returnWarehouseId"), "return warehouse ID must be a number");
            need(&mut e, !blank("returnReasonId") && !digits("returnReasonId"), "return reason ID must be a number");
            origin(&mut e);
            base(&mut e, &["shipway.com"]);
        }
        "bluedart" => {
            need(&mut e, blank("clientId"), "client ID is required");
            need(&mut e, blank("clientSecret"), "client secret is required");
            need(&mut e, blank("loginId"), "login ID is required");
            need(&mut e, blank("licenceKey"), "licence key is required");
            need(&mut e, blank("customerCode"), "customer code is required");
            need(&mut e, !re(r"^[A-Za-z]{3}$", &t("originArea")), "origin area code must be 3 letters");
            origin(&mut e);
            base(&mut e, &["bluedart.com"]);
        }
        "dtdc" => {
            need(&mut e, blank("apiKey"), "API key is required");
            need(&mut e, blank("customerCode"), "customer code is required");
            origin(&mut e);
            need(&mut e, blank("trackingUsername") != blank("trackingPassword"), "tracking needs both the username and the password");
            base(&mut e, &["shipsy.io", "shipsy.in"]);
        }
        "india-post" => {
            origin(&mut e);
            let fee = t("codFeeRupees");
            if !fee.is_empty() && !re(r"^[0-9]+(\.[0-9]+)?$", &fee) {
                return Err(hand_back("india-post COD fee: JS Number() decides"));
            }
            if !blank("tariffOverride") {
                return Err(hand_back("india-post tariff override (parseTariffOverride)"));
            }
        }
        "xpressbees" => {
            need(&mut e, !email(&t("email")), "a valid login email is required");
            need(&mut e, blank("password"), "password is required");
            need(&mut e, blank("warehouseName"), "pickup warehouse name is required");
            origin(&mut e);
            base(&mut e, &["xpressbees.com"]);
        }
        "ekart" => {
            need(&mut e, blank("clientId"), "client ID is required");
            need(&mut e, blank("username"), "API username is required");
            need(&mut e, blank("password"), "API password is required");
            origin(&mut e);
            need(&mut e, blank("sellerName"), "seller name is required");
            need(&mut e, blank("sellerAddress"), "seller billing address is required");
            gstin(&mut e);
            let s = t("webhookSecret");
            need(&mut e, !s.is_empty() && (s.len() < 6 || s.len() > 30), "webhook secret must be 6 to 30 characters");
            base(&mut e, &["ekartlogistics.in"]);
        }
        "shadowfax" => {
            need(&mut e, blank("apiToken"), "API key is required");
            origin(&mut e);
            gstin(&mut e);
            base(&mut e, &["shadowfax.in"]);
        }
        "dhl-express" => {
            need(&mut e, blank("apiKey"), "API key is required");
            need(&mut e, blank("apiSecret"), "API secret is required");
            need(&mut e, !re(r"^\d{6,12}$", &t("accountNumber")), "DHL account number must be digits");
            origin(&mut e);
            need(&mut e, blank("originCity"), "origin city is required");
            iec(&mut e);
        }
        "fedex" => {
            need(&mut e, blank("clientId"), "API key is required");
            need(&mut e, blank("clientSecret"), "secret key is required");
            let (acct, pin, city) = (t("accountNumber"), t("originPincode"), t("originCity"));
            if !acct.is_empty() || !pin.is_empty() || !city.is_empty() {
                need(&mut e, !re(r"^\d{9,12}$", &acct), "FedEx account number must be 9 digits");
                need(&mut e, !pincode_valid(&pin), "origin PIN code must be 6 digits");
                need(&mut e, city.is_empty(), "origin city is required");
            }
            iec(&mut e);
        }
        "shipglobal" => {
            let user = raw("username").or(raw("email")).unwrap_or("").trim().to_string();
            need(&mut e, user.is_empty(), "API username is required");
            need(&mut e, raw("password").unwrap_or("").is_empty(), "API password is required");
            origin(&mut e);
            need(&mut e, blank("originCity"), "origin city is required");
            iec(&mut e);
        }
        "cod" | "manual" | "razorpay" | "razorpay_upi" | "cashfree" | "decentro" | "snapmint" | "velocity" => return super::pay_core::payment_errors(id, r),
        // Storage (store.updateStorage): the local folder takes anything; R2 and S3 as their factories.
        "local" => {}
        "r2" => {
            for k in ["accountId", "accessKeyId", "secretAccessKey", "bucket"] {
                need(&mut e, blank(k), &format!("{k} is required"));
            }
            let acct = t("accountId");
            need(&mut e, !acct.is_empty() && !re(r"^[a-fA-F0-9]{32}$", &acct), "accountId must be the 32-character Cloudflare account ID");
            need(&mut e, !re(r"^https?://", &t("publicBaseUrl")), "publicBaseUrl must start with https://");
        }
        "s3" => {
            for k in ["accessKeyId", "secretAccessKey", "region", "bucket"] {
                need(&mut e, blank(k), &format!("{k} is required"));
            }
            let public = t("publicBaseUrl");
            need(&mut e, !public.is_empty() && !re(r"^https?://", &public), "publicBaseUrl must start with https://");
        }
        other => return Err(hand_back(format!("validateConfig for {other} is not ported"))),
    }
    Ok(e)
}

/// `prepareProviderSettings(input, current, registry, settingsSecret(), kind)`: masked secrets
/// filled from `current`, every enabled provider checked by its factory, secret fields
/// encrypted (blobs under an older key moved onto the current one when the current key opens them).
pub(super) fn prepare_providers(ctx: &Ctx<'_>, mut input: Value, current: &Value, reg: &[&Value], kind: &str) -> R<Value> {
    let Some(secret) = ctx.keys.current.clone() else { return Err(hand_back("no SETTINGS_SECRET")) };
    let empty = serde_json::Map::new();
    let mut providers = input.get("providers").and_then(Value::as_object).cloned().unwrap_or_default();
    for (id, cfg) in providers.iter_mut() {
        let raw = cfg.as_object().ok_or_else(|| hand_back("provider config not an object"))?;
        let stored = current.get("providers").and_then(|p| p.get(id)).and_then(Value::as_object).unwrap_or(&empty);
        match merge_masked(stored, raw) {
            Ok(m) => *cfg = Value::Object(m),
            Err(field) => {
                return Err(Out::Err(RpcError::new(
                    "BAD_REQUEST",
                    400,
                    format!("You changed \"{field}\", so type the secret key again. For safety, a saved key is never reused for a new bucket or address."),
                )))
            }
        }
    }
    let enabled: Vec<String> = input.get("enabled").and_then(Value::as_array).map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
    for id in &enabled {
        let Some(f) = reg.iter().find(|f| f["id"] == id.as_str()) else {
            return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("Unknown {kind} {id}"))));
        };
        let mut view = serde_json::Map::new();
        if let Some(from) = f.get("credentialsFrom").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            if let Some(b) = providers.get(from).and_then(Value::as_object) {
                view.extend(b.clone());
            }
        }
        if let Some(own) = providers.get(id).and_then(Value::as_object) {
            view.extend(own.clone());
        }
        for v in view.values_mut() {
            if v.as_str().is_some_and(is_encrypted) {
                *v = Value::String("x".repeat(8));
            }
        }
        let errors = provider_errors(id, &view)?;
        if !errors.is_empty() {
            let label = f["label"].as_str().unwrap_or(id);
            return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("{label}: {}", errors.join(", ")))));
        }
    }
    let only_current = crate::crypto::Keyring { current: Some(secret.clone()), previous: vec![] };
    let prefix = format!("v2.{}.", crate::crypto::key_id(&secret));
    for (id, cfg) in providers.iter_mut() {
        let Some(m) = cfg.as_object_mut() else { continue };
        for (k, v) in m.iter_mut() {
            let Some(s) = v.as_str() else { return Err(hand_back("provider value not text")) };
            let next = if is_encrypted(s) {
                if s.starts_with(&prefix) {
                    s.to_string()
                } else {
                    match crate::crypto::decrypt_secret(s, &only_current) {
                        Ok(Some(plain)) => crate::crypto::encrypt_secret(&plain, &secret),
                        Ok(None) => s.to_string(),
                        Err(w) => return Err(hand_back(w)),
                    }
                }
            } else if !s.is_empty() && super::settings_reads::is_secret(reg, id, k) {
                crate::crypto::encrypt_secret(s, &secret)
            } else {
                s.to_string()
            };
            *v = Value::String(next);
        }
    }
    input["providers"] = Value::Object(providers);
    Ok(input)
}

async fn store_apps(ctx: &Ctx<'_>) -> R<Vec<String>> {
    let row = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let apps: Option<Value> = row.and_then(|r| r.get(0));
    Ok(super::dashboard::apps_installed(apps.as_ref()))
}

/// `store.updateNotifications`: the channels saved with their secrets encrypted, answered with
/// them masked.
pub async fn s9_store_notifications(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::settings_reads as sr;
    let input = parse_in(zprog!("in_s9_store_notifications"), &i)?;
    let row = query_opt_c(ctx, r#"select "notifications" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<Value> = row.and_then(|r| r.get(0));
    let current = sr::parse_notifications(raw.as_ref()).to_value();
    let reg = sr::registry("notifications", &store_apps(ctx).await?);
    let next = prepare_providers(ctx, input, &current, &reg, "notification channel")?;
    let saved = query_opt_c(ctx, r#"update "store" set "notifications" = $1 where "store"."id" = $2 returning "notifications""#, &[&next, &ctx.scope.member.store_id]).await?;
    let out = match saved {
        Some(r) => {
            let blob: Option<Value> = r.get(0);
            V::J(sr::present(ctx, sr::parse_notifications(blob.as_ref()), &reg)?.to_value())
        }
        None => V::Null,
    };
    record_change(ctx, "store.updateNotifications", &i, &out).await;
    Ok(out)
}

/// `store.updateShipping`: courier settings (packages and the off switches stay as stored),
/// secrets encrypted; the ship-from PIN from the default location until the merchant sets one.
pub async fn s9_store_shipping(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::settings_reads as sr;
    let mut input = parse_in(zprog!("in_s9_store_shipping"), &i)?;
    let Some(o) = input.as_object_mut() else { return Err(hand_back("input not an object")) };
    let origin_set = o.shift_remove("originPincodeSet").and_then(|v| v.as_bool()) == Some(true);
    let row = query_one_c_settings(ctx, r#"select "shipping" from "store" where "store"."id" = $1 for update"#, &[&ctx.scope.member.store_id]).await?;
    let raw = if row.is_null() { None } else { Some(row) };
    let current = super::shipping_settings::parse_shipping_settings(raw.as_ref()).to_value();
    // TS `{ ...settings, inactive: current.inactive, boxPresets: current.boxPresets }`: an
    // undefined one is dropped, never stored as null (a null breaks the next read).
    for k in ["inactive", "boxPresets"] {
        match current.get(k).filter(|v| !v.is_null()) {
            Some(v) => {
                o.insert(k.into(), v.clone());
            }
            None => {
                o.shift_remove(k);
            }
        }
    }
    let reg = sr::registry("shipping", &store_apps(ctx).await?);
    let mut next = prepare_providers(ctx, input, &current, &reg, "courier")?;
    let saved_origin = raw.as_ref().and_then(|b| b.get("policy")).and_then(|p| p.get("originPincode")).is_some_and(Value::is_string);
    if !(origin_set || saved_origin) {
        let home = query_opt_c(ctx, r#"select "pincode" from "location" where ("location"."is_default" = true and "location"."active" = true) limit 1"#, &[]).await?;
        let pin = home.and_then(|r| r.get::<_, Option<String>>(0)).map(|p| super::input::js_trim(&p).to_string());
        let Some(policy) = next.get_mut("policy").and_then(Value::as_object_mut) else { return Err(hand_back("shipping policy not an object")) };
        match pin {
            Some(p) if !p.is_ascii() => return Err(hand_back("location PIN not ASCII")),
            Some(p) if pincode_valid(&p) => {
                policy.insert("originPincode".into(), Value::String(p));
            }
            _ => {
                policy.shift_remove("originPincode");
            }
        }
    }
    let saved = query_opt_c(ctx, r#"update "store" set "shipping" = $1 where "store"."id" = $2 returning "shipping""#, &[&next, &ctx.scope.member.store_id]).await?;
    let out = match saved {
        Some(r) => {
            let blob: Option<Value> = r.get(0);
            V::J(sr::present(ctx, super::shipping_settings::parse_shipping_settings(blob.as_ref()), &reg)?.to_value())
        }
        None => V::Null,
    };
    record_change(ctx, "store.updateShipping", &i, &out).await;
    Ok(out)
}
