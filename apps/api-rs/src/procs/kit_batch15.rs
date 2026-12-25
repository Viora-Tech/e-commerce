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
    let mut set = |live: &mut HashMap<String, bool>, key: String, v: bool| -> R<()> {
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
