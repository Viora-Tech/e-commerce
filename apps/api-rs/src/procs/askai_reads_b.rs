//! Ask AI read tools, part B: Rust ports of
//!
//! - `findProducts`, `productDetails`, `listCollections`, `orderDetails`
//!   (packages/api/src/services/ai/assistant/read-tools.ts), with private copies of
//!   `findCollections` / `findProductsByName` / `oneProduct` / `ProposalProblem`
//!   (assistant/actions/resolve.ts), `variantPriceFacts` (assistant/variant-facts.ts),
//!   `descriptionText` (@commerce/ai), `parseStoreTax` + `chargedGstRate` (core tax settings).
//! - `storeSearch` (packages/api/src/services/ai/search-tool.ts) with core's `searchStore`
//!   (store-search/search.ts + snippet.ts), `richTextToText` (blog/text.ts), the policy handles
//!   and `publishedFactEntries` (sales-channels/knowledge.ts + knowledge-service.ts).
//!
//! Every SQL statement is the one Drizzle sends (same tables, joins, filters, ORDER BY and
//! LIMIT), so ties come back in the same order. Two deliberate differences, both identical in
//! result: a single-name `in ($1)` is written `= $1` (what Postgres turns it into), and the
//! store row is read `where id = $1` (RLS `store_isolation` shows only that row anyway).
//!
//! JS behaviour that would throw in TS (a Lexical `children` that is not iterable, a `null`
//! child, an HTML entity past U+10FFFF) hands the call back with `Out::Fallback`.
use super::ai_client::{js_trim, u16len};
use super::askai_kit::{answer_table, fact, guard, money, safe_title, Cell, ToolEnv};
use super::{query_c, query_opt_c, R};
use crate::rpc::Out;
use crate::Ctx;
use chrono::{DateTime, TimeZone, Utc};
use regex::Regex;
use serde_json::{json, Value};
use std::sync::OnceLock;
use tokio_postgres::types::ToSql;

/// Runs one of this file's tools; None when `name` is not one of them.
pub async fn run(name: &str, ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> Option<R<Value>> {
    Some(match name {
        "findProducts" => find_products(ctx, env, input).await,
        "productDetails" => product_details(ctx, env, input).await,
        "listCollections" => list_collections(ctx, env).await,
        "orderDetails" => order_details(ctx, env, input).await,
        "storeSearch" => store_search(ctx, env, input).await,
        _ => return None,
    })
}

// ---- small helpers ----------------------------------------------------------------------------

fn fallback(why: &str) -> Out {
    Out::Fallback(format!("askai_reads_b: {why}"))
}

/// Positional parameters built up as the SQL grows.
struct Ps(Vec<Box<dyn ToSql + Sync + Send>>);

impl Ps {
    fn new() -> Self {
        Ps(Vec::new())
    }
    fn add<T: ToSql + Sync + Send + 'static>(&mut self, v: T) -> String {
        self.0.push(Box::new(v));
        format!("${}", self.0.len())
    }
    fn refs(&self) -> Vec<&(dyn ToSql + Sync)> {
        self.0.iter().map(|b| &**b as &(dyn ToSql + Sync)).collect()
    }
}

/// JS whitespace (`\s`) inside a character class.
const WS_IN: &str = r"\t\n\x0B\x0C\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}";

fn is_ws(c: char) -> bool {
    super::ai_client::is_js_ws(c)
}

/// `s.replace(/\s+/g, ' ')`.
fn collapse_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_ws = false;
    for c in s.chars() {
        if is_ws(c) {
            if !in_ws {
                out.push(' ');
            }
            in_ws = true;
        } else {
            out.push(c);
            in_ws = false;
        }
    }
    out
}

/// `s.slice(0, n)` in UTF-16 units (an emoji cut in half becomes U+FFFD; TS keeps a lone
/// surrogate there).
fn js_head(s: &str, n: usize) -> String {
    let u: Vec<u16> = s.encode_utf16().collect();
    if u.len() <= n {
        return s.to_string();
    }
    String::from_utf16_lossy(&u[..n])
}

/// `norm` in resolve.ts: `s.trim().toLowerCase()`.
fn norm(s: &str) -> String {
    js_trim(s).to_lowercase()
}

/// A whole JSON number (`5` or `5.0`, as zod's `.int()` accepts both).
fn int_of(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_f64().filter(|f| f.fract() == 0.0 && f.abs() < 9.0e15).map(|f| f as i64))
}

/// JS truthiness of a JSON value.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(true),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `text.replace(/[%_]/g, '')` inside `%...%`.
fn like_pattern(text: &str) -> String {
    format!("%{}%", js_trim(text).replace(['%', '_'], ""))
}

/// `guarded(env, text, max)` (read-tools.ts) is `guardData` + taint, the kit's `guard`.
fn guarded(env: &ToolEnv, text: Option<&str>, max: usize) -> String {
    guard(env, text.unwrap_or(""), max)
}

/// Phone numbers and emails a customer typed never reach the model (read-tools.ts and
/// snippet.ts have the same two regexes; JS `\w`/`\d` are ASCII, `\s` is JS whitespace).
fn scrub_contact(text: &str) -> String {
    static RE: OnceLock<(Regex, Regex)> = OnceLock::new();
    let (email, phone) = RE.get_or_init(|| {
        (
            Regex::new(r"[A-Za-z0-9_.+-]+@[A-Za-z0-9_-]+\.[A-Za-z0-9_.]+").expect("email re"),
            Regex::new(&format!(r"\+?[0-9][0-9{WS_IN}-]{{6,}}[0-9]")).expect("phone re"),
        )
    });
    let a = email.replace_all(text, regex::NoExpand("[email hidden]"));
    phone.replace_all(&a, regex::NoExpand("[number hidden]")).into_owned()
}

/// Case-insensitive ASCII letters of a word: `[sS][cC]...` (JS `/i` without `u` never folds
/// non-ASCII letters onto ASCII, Rust `(?i)` would).
fn ci(word: &str) -> String {
    word.chars()
        .map(|c| if c.is_ascii_alphabetic() { format!("[{}{}]", c.to_ascii_lowercase(), c.to_ascii_uppercase()) } else { regex::escape(&c.to_string()) })
        .collect()
}

// ---- resolve.ts (private copies) -------------------------------------------------------------

struct FoundCollection {
    id: uuid::Uuid,
}

/// `findCollections(tx, [name]).found[0]`.
async fn find_collection(ctx: &Ctx<'_>, name: &str) -> R<Option<FoundCollection>> {
    let w = norm(name);
    if w.is_empty() {
        return Ok(None);
    }
    let rows = query_c(
        ctx,
        r#"select "id", "title", "handle", "kind" from "collection" where (lower("collection"."title") = $1 or "collection"."handle" = $1)"#,
        &[&w],
    )
    .await?;
    for r in &rows {
        let title: String = r.get(1);
        let handle: String = r.get(2);
        if norm(&title) == w || handle == w {
            return Ok(Some(FoundCollection { id: r.get(0) }));
        }
    }
    Ok(None)
}

struct FoundProduct {
    id: uuid::Uuid,
}

/// `oneProduct(tx, name)`: handle or exact title first, then a title containing the words;
/// `Err(message)` is the `ProposalProblem`.
async fn one_product(ctx: &Ctx<'_>, name: &str) -> R<Result<FoundProduct, String>> {
    let w = norm(name);
    if !w.is_empty() {
        let rows = query_c(
            ctx,
            r#"select "id", "title", "handle" from "product" where ("product"."is_system_test" = false and ("product"."handle" = $1 or lower("product"."title") = $1))"#,
            &[&w],
        )
        .await?;
        if let Some(r) = rows.first() {
            return Ok(Ok(FoundProduct { id: r.get(0) }));
        }
    }
    let pat = like_pattern(name);
    let like = query_opt_c(
        ctx,
        r#"select "id", "title", "handle" from "product" where ("product"."is_system_test" = false and "product"."title" ilike $1) limit $2"#,
        &[&pat, &1i64],
    )
    .await?;
    if let Some(r) = like {
        return Ok(Ok(FoundProduct { id: r.get(0) }));
    }
    Ok(Err(format!("No product called \"{name}\" in this store. Use findProducts to look it up.")))
}

fn not_found(msg: String) -> Value {
    json!({ "facts": [fact("Not found", msg)] })
}

// ---- findProducts -------------------------------------------------------------------------------

async fn find_products(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let mut ps = Ps::new();
    let mut wh: Vec<String> = Vec::new();
    wh.push(format!(r#""product"."is_system_test" = {}"#, ps.add(false)));
    wh.push(format!(r#""product"."status" <> {}"#, ps.add("archived".to_string())));
    if let Some(s) = input.get("search").and_then(Value::as_str) {
        if !js_trim(s).is_empty() {
            wh.push(format!(r#""product"."title" ilike {}"#, ps.add(like_pattern(s))));
        }
    }
    if let Some(t) = input.get("tag").and_then(Value::as_str) {
        let t = js_trim(t);
        if !t.is_empty() {
            wh.push(format!(r#""product"."tags" @> {}::text[]"#, ps.add(vec![t.to_string()])));
        }
    }
    if let Some(c) = input.get("collection").and_then(Value::as_str) {
        if !c.is_empty() {
            let Some(found) = find_collection(ctx, c).await? else {
                return Ok(json!({ "facts": [fact("Collection", format!("none called \"{c}\""))] }));
            };
            wh.push(format!(
                r#""product"."id" in (select "collection_product"."product_id" from "collection_product" where "collection_product"."collection_id" = {})"#,
                ps.add(found.id)
            ));
        }
    }
    let limit = input.get("limit").and_then(int_of).unwrap_or(10);
    let where_sql = wh.join(" and ");
    let rows_sql = format!(
        r#"select "product"."handle", "product"."title", "product"."status", min("variant"."price_paise"), max("variant"."price_paise"), coalesce(sum("inventory_level"."on_hand" - "inventory_level"."reserved"), 0)::int from "product" left join "variant" on ("variant"."product_id" = "product"."id" and "variant"."archived_at" is null) left join "inventory_level" on ("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."fulfils_online" = true) where ({where_sql}) group by "product"."id" order by "product"."title" asc limit {limit}"#
    );
    let refs = ps.refs();
    let rows = query_c(ctx, &rows_sql, &refs).await?;
    let count_sql = format!(r#"select count(*) from "product" where ({where_sql})"#);
    let total: Option<i64> = query_c(ctx, &count_sql, &refs).await?.first().map(|r| r.get(0));
    if rows.is_empty() {
        return Ok(json!({ "facts": [fact("Products found", "none")] }));
    }
    struct P {
        handle: String,
        title: String,
        status: String,
        low: Option<i32>,
        high: Option<i32>,
        stock: i32,
    }
    let ps_rows: Vec<P> = rows
        .iter()
        .map(|r| P { handle: r.get(0), title: r.get(1), status: r.get(2), low: r.get(3), high: r.get(4), stock: r.get(5) })
        .collect();
    let titles: Vec<String> = ps_rows.iter().map(|r| safe_title(env, &r.title)).collect();
    let price = |r: &P| {
        if r.low == r.high {
            money(r.low.unwrap_or(0) as i64)
        } else {
            format!("{} to {}", money(r.low.unwrap_or(0) as i64), money(r.high.unwrap_or(0) as i64))
        }
    };
    let table = answer_table(
        &[("product", "text"), ("handle", "text"), ("price", "text"), ("available", "count"), ("status", "label")],
        ps_rows
            .iter()
            .enumerate()
            .map(|(i, r)| {
                (
                    Some(r.handle.clone()),
                    vec![
                        ("product", Cell::S(titles[i].clone())),
                        ("handle", Cell::S(r.handle.clone())),
                        ("price", Cell::S(price(r))),
                        ("available", Cell::N(r.stock as f64)),
                        ("status", Cell::S(r.status.clone())),
                    ],
                )
            })
            .collect(),
        None,
        None,
        None,
    );
    let n = ps_rows.len() as i64;
    let shown = total.unwrap_or(n);
    let mut facts = vec![fact(
        "Products found",
        format!("{}{}", shown, if total.unwrap_or(0) > n { format!(" (showing {n})") } else { String::new() }),
    )];
    for (i, r) in ps_rows.iter().enumerate() {
        facts.push(fact(titles[i].clone(), format!("handle {}, {}, {} in stock, {}", r.handle, price(r), r.stock, r.status)));
    }
    Ok(json!({ "table": table, "facts": facts }))
}

// ---- productDetails -----------------------------------------------------------------------------

/// `priceBeforeGst`: `Math.round(price * 100 / (100 + rate))`.
fn price_before_gst(price: i64, rate: i64) -> i64 {
    let rate = rate.max(0) as f64;
    js_round((price as f64 * 100.0) / (100.0 + rate)) as i64
}

/// JS `Math.round` (halves towards +∞).
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

struct VariantRow {
    title: String,
    price: Option<i32>,
    mrp: Option<i32>,
    cost: Option<i32>,
    gst: i64,
}

/// `variantPriceFacts(rows, { money, title: safeTitle })`.
fn variant_price_facts(env: &ToolEnv, rows: &[VariantRow]) -> Vec<Value> {
    let mut facts = Vec::new();
    for v in rows {
        let of = if v.title == "Default" { String::new() } else { format!(", {}", safe_title(env, &v.title)) };
        let price_value = match v.price {
            None => "not set yet".to_string(),
            Some(p) => format!(
                "{}{}{}",
                money(p as i64),
                match v.mrp {
                    Some(m) if m != 0 => format!(" (MRP {})", money(m as i64)),
                    _ => String::new(),
                },
                if v.gst > 0 { format!(", GST {}% included", v.gst) } else { String::new() }
            ),
        };
        facts.push(fact(format!("Price{of}"), price_value));
        facts.push(fact(
            format!("Cost price{of}"),
            match v.cost {
                None => "not set on this variant (no cost price)".to_string(),
                Some(c) => format!("{} per piece (weighted average landed cost)", money(c as i64)),
            },
        ));
        let (Some(p), Some(c)) = (v.price, v.cost) else { continue };
        let before = price_before_gst(p as i64, v.gst);
        if v.gst > 0 {
            facts.push(fact(format!("Price before GST{of}"), money(before)));
        }
        facts.push(fact(
            format!("Profit per piece before GST{of}"),
            format!("{} (price before GST − cost price; before discounts, shipping, packing and fees)", money(before - c as i64)),
        ));
    }
    facts
}

async fn product_details(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let name = input.get("product").and_then(Value::as_str).unwrap_or("");
    let found = match one_product(ctx, name).await? {
        Ok(f) => f,
        Err(msg) => return Ok(not_found(msg)),
    };
    let Some(row) = query_opt_c(
        ctx,
        r#"select "id", "title", "handle", "status", "is_gift_card", "gst_rate_percent", "tags", "product_type", "vendor", "description", "seo_title", "seo_description" from "product" where "product"."id" = $1"#,
        &[&found.id],
    )
    .await?
    else {
        return Ok(json!({ "facts": [] }));
    };
    let id: uuid::Uuid = row.get(0);
    let title: String = row.get(1);
    let handle: String = row.get(2);
    let status: String = row.get(3);
    let is_gift_card: bool = row.get(4);
    let product_rate: Option<i32> = row.get(5);
    let tags: Vec<String> = row.get(6);
    let product_type: Option<String> = row.get(7);
    let vendor: Option<String> = row.get(8);
    let description: Option<Value> = row.get(9);
    let seo_title: Option<String> = row.get(10);
    let seo_description: Option<String> = row.get(11);

    let variants = query_c(
        ctx,
        r#"select "title", "price_paise", "mrp_paise", "cost_paise", "taxable", "gst_rate_percent", "requires_shipping" from "variant" where ("variant"."product_id" = $1 and "variant"."archived_at" is null) order by "variant"."position" asc limit $2"#,
        &[&id, &10i64],
    )
    .await?;
    let shop = query_opt_c(ctx, r#"select "gst_rate_percent", "apps" from "store" where "store"."id" = $1 limit $2"#, &[&env.store_id, &1i64]).await?;
    let shop_rate: Option<i32> = shop.as_ref().map(|r| r.get(0));
    let apps: Option<Value> = shop.as_ref().and_then(|r| r.get::<_, Option<Value>>(1));
    let composition = super::products::tax_composition(apps.as_ref());
    let mut rows: Vec<VariantRow> = Vec::new();
    let mut no_shipping: Vec<String> = Vec::new();
    for v in &variants {
        let vtitle: String = v.get(0);
        let taxable: bool = v.get(4);
        let vrate: Option<i32> = v.get(5);
        let requires_shipping: bool = v.get(6);
        let gst = if taxable && !is_gift_card {
            let rate = vrate.or(product_rate).or(shop_rate).unwrap_or(18) as i64;
            if composition {
                0
            } else {
                rate.max(0)
            }
        } else {
            0
        };
        if !requires_shipping {
            no_shipping.push(vtitle.clone());
        }
        rows.push(VariantRow { title: vtitle, price: v.get(1), mrp: v.get(2), cost: v.get(3), gst });
    }
    let stock: Option<i64> = query_opt_c(
        ctx,
        r#"select sum("inventory_level"."on_hand" - "inventory_level"."reserved") from "inventory_level" inner join "variant" on ("variant"."id" = "inventory_level"."variant_id" and "inventory_level"."fulfils_online" = true) where "variant"."product_id" = $1"#,
        &[&id],
    )
    .await?
    .and_then(|r| r.get::<_, Option<i64>>(0));

    let mut facts = vec![fact("Title", safe_title(env, &title)), fact("Handle", handle), fact("Status", status)];
    facts.extend(variant_price_facts(env, &rows));
    if !no_shipping.is_empty() {
        let names: Vec<String> = no_shipping.iter().map(|t| safe_title(env, t)).collect();
        facts.push(fact("Needs no shipping", names.join(", ")));
    }
    facts.push(fact("In stock", stock.unwrap_or(0).to_string()));
    let or = |s: String, d: &str| if s.is_empty() { d.to_string() } else { s };
    facts.push(fact("Tags", or(guarded(env, Some(tags.join(", ").as_str()), 300), "none")));
    facts.push(fact("Type", or(guarded(env, product_type.as_deref(), 100), "not set")));
    facts.push(fact("Brand", or(guarded(env, vendor.as_deref(), 100), "not set")));
    let desc = description_text(description.as_ref().unwrap_or(&Value::Null)).map_err(|e| fallback(&e))?;
    facts.push(fact("Description", or(guarded(env, Some(desc.as_str()), 900), "empty")));
    facts.push(fact("Search title", or(guarded(env, seo_title.as_deref(), 120), "not set")));
    facts.push(fact("Search description", or(guarded(env, seo_description.as_deref(), 320), "not set")));
    Ok(json!({ "facts": facts }))
}

/// The children a JS `for (const child of node.children ?? [])` walks: an array's items; a
/// string's characters never add text (skipped); anything else throws in JS.
fn children(node: &Value) -> Result<&[Value], String> {
    match node.get("children") {
        None | Some(Value::Null) | Some(Value::String(_)) => Ok(&[]),
        Some(Value::Array(a)) => Ok(a.as_slice()),
        Some(_) => Err("rich text children is not iterable (TS throws)".into()),
    }
}

/// `descriptionText(value)` (@commerce/ai product-writer/description.ts).
fn description_text(value: &Value) -> Result<String, String> {
    if let Value::String(s) = value {
        return Ok(js_trim(s).to_string());
    }
    let root = match value {
        Value::Object(m) => m.get("root"),
        _ => None,
    };
    let Some(root) = root.filter(|r| truthy(Some(*r)) && (r.is_object() || r.is_array())) else { return Ok(String::new()) };
    const BLOCKS: [&str; 4] = ["paragraph", "heading", "listitem", "quote"];
    fn walk(node: &Value, line: &mut Vec<String>, lines: &mut Vec<String>) -> Result<(), String> {
        if !truthy(Some(node)) {
            return Ok(());
        }
        let ty = node.get("type").and_then(Value::as_str);
        if ty == Some("text") {
            if let Some(Value::String(t)) = node.get("text") {
                line.push(t.clone());
            }
        }
        if ty == Some("linebreak") {
            line.push(" ".into());
        }
        for child in children(node)? {
            if child.is_null() {
                return Err("rich text child is null (TS throws)".into());
            }
            let cty = child.get("type").and_then(Value::as_str);
            if let Some(cty) = cty.filter(|t| BLOCKS.contains(t)) {
                let mut own = Vec::new();
                walk(child, &mut own, lines)?;
                let joined = own.join("");
                let text = js_trim(&joined);
                if !text.is_empty() {
                    lines.push(if cty == "listitem" { format!("- {text}") } else { text.to_string() });
                }
            } else {
                walk(child, line, lines)?;
            }
        }
        Ok(())
    }
    let mut lines = Vec::new();
    let mut loose = Vec::new();
    walk(root, &mut loose, &mut lines)?;
    let joined = loose.join("");
    let lead = js_trim(&joined);
    if !lead.is_empty() {
        lines.insert(0, lead.to_string());
    }
    Ok(lines.join("\n"))
}

// ---- listCollections ----------------------------------------------------------------------------

async fn list_collections(ctx: &Ctx<'_>, env: &ToolEnv) -> R<Value> {
    let rows = query_c(
        ctx,
        r#"select "collection"."title", "collection"."handle", "collection"."kind", "collection"."status", count("collection_product"."id") from "collection" left join "collection_product" on "collection_product"."collection_id" = "collection"."id" group by "collection"."id" order by "collection"."title" asc limit $1"#,
        &[&40i64],
    )
    .await?;
    if rows.is_empty() {
        return Ok(json!({ "facts": [fact("Collections", "none yet")] }));
    }
    struct C {
        title: String,
        handle: String,
        kind: String,
        status: String,
        products: i64,
    }
    let cs: Vec<C> = rows.iter().map(|r| C { title: r.get(0), handle: r.get(1), kind: r.get(2), status: r.get(3), products: r.get(4) }).collect();
    let titles: Vec<String> = cs.iter().map(|c| safe_title(env, &c.title)).collect();
    let table = answer_table(
        &[("collection", "text"), ("handle", "text"), ("products", "count"), ("status", "label")],
        cs.iter()
            .enumerate()
            .map(|(i, c)| {
                (
                    Some(c.handle.clone()),
                    vec![
                        ("collection", Cell::S(titles[i].clone())),
                        ("handle", Cell::S(c.handle.clone())),
                        ("products", Cell::N(c.products as f64)),
                        ("status", Cell::S(c.status.clone())),
                    ],
                )
            })
            .collect(),
        None,
        None,
        None,
    );
    let facts: Vec<Value> = cs
        .iter()
        .enumerate()
        .map(|(i, c)| {
            fact(
                titles[i].clone(),
                format!("handle {}, {}, {} products{}", c.handle, c.kind, c.products, if c.status == "draft" { ", hidden" } else { "" }),
            )
        })
        .collect();
    Ok(json!({ "table": table, "facts": facts }))
}

// ---- orderDetails -------------------------------------------------------------------------------

async fn order_details(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let number = input.get("number").and_then(int_of).ok_or_else(|| fallback("orderDetails number is not an integer"))?;
    // TS sends it as an int4 parameter: anything larger fails in Postgres.
    let n32: i32 = i32::try_from(number).map_err(|_| fallback("order number out of int4 range (TS fails in Postgres)"))?;
    let rows = query_c(
        ctx,
        r#"select "order"."id", "order"."number", "order"."status", "order"."payment_status", "order"."fulfillment_status", "order"."total_paise", "order"."placed_at", "order"."customer_note", "customer"."name" from "order" left join "customer" on "customer"."id" = "order"."customer_id" where "order"."number" = $1"#,
        &[&n32],
    )
    .await?;
    let Some(row) = rows.first() else {
        return Ok(json!({ "facts": [fact(format!("Order #{number}"), "not found in this store")] }));
    };
    let id: uuid::Uuid = row.get(0);
    let num: i32 = row.get(1);
    let status: String = row.get(2);
    let payment: String = row.get(3);
    let fulfillment: String = row.get(4);
    let total: i32 = row.get(5);
    let placed: DateTime<Utc> = row.get(6);
    let note: Option<String> = row.get(7);
    let name: Option<String> = row.get(8);
    let lines = query_c(ctx, r#"select "title", "variant_title", "quantity" from "order_line" where "order_line"."order_id" = $1 limit $2"#, &[&id, &12i64]).await?;
    let notes: i64 = query_c(ctx, r#"select count(*) from "order_note" where "order_note"."order_id" = $1"#, &[&id]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    // `(name ?? '').trim().split(/\s+/)[0]`
    let name_s = name.unwrap_or_default();
    let first = js_trim(&name_s).split(is_ws).next().unwrap_or("").to_string();
    let now_ms = env.now().timestamp_millis();
    let age = (now_ms - placed.timestamp_millis()).div_euclid(86_400_000);
    let mut facts = vec![
        fact("Order", format!("#{num}")),
        fact("Status", format!("{status}, payment {payment}, shipping {fulfillment}")),
        fact("Total", money(total as i64)),
        fact("Placed", format!("{} ({} days ago)", super::askai_kit::day(placed), age)),
    ];
    for l in &lines {
        let t: Option<String> = l.get(0);
        let vt: Option<String> = l.get(1);
        let q: i32 = l.get(2);
        let label = safe_title(env, t.as_deref().unwrap_or("Item"));
        let variant = match vt.as_deref() {
            Some(v) if !v.is_empty() && v != "Default" => format!(" {}", safe_title(env, v)),
            _ => String::new(),
        };
        facts.push(fact(label, format!("{q} ×{variant}")));
    }
    facts.push(fact("Notes on the timeline", notes.to_string()));
    let has_note = note.as_deref().is_some_and(|n| !n.is_empty());
    if let Some(n) = note.as_deref().filter(|n| !n.is_empty()) {
        facts.push(fact("Customer note", guard(env, &scrub_contact(n), 300)));
    }
    if !first.is_empty() {
        facts.push(fact("Customer first name", guard(env, &first, 40)));
    }
    let mut shared: Vec<&str> = Vec::new();
    if !first.is_empty() {
        shared.push("customer first name");
    }
    if has_note {
        shared.push("customer note (phone numbers and emails hidden)");
    }
    Ok(json!({ "facts": facts, "shared": shared }))
}

// ---- storeSearch --------------------------------------------------------------------------------

pub(super) const KINDS: [&str; 6] = ["product", "policy", "page", "article", "knowledge", "reply"];
const POLICY_HANDLES: [&str; 5] = ["refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information"];
const MAX_LEXEMES: usize = 12;
const CANDIDATES: usize = 12;
const SNIPPET_MAX: usize = 480;
const LEAD_MAX: usize = 280;

fn kind_weight(kind: &str) -> f64 {
    match kind {
        "knowledge" => 1.25,
        "policy" => 1.15,
        "article" => 0.95,
        _ => 1.0,
    }
}

fn kind_label(kind: &str) -> &'static str {
    match kind {
        "product" => "Product page",
        "policy" => "Policy",
        "page" => "Page",
        "article" => "Blog post",
        "knowledge" => "Knowledge base",
        _ => "Past team reply",
    }
}

struct Found {
    kind: &'static str,
    title: String,
    body: String,
    handle: Option<String>,
    admin_path: String,
    score: f64,
}

/// `quote(lexeme)`: a tsquery literal.
fn quote(l: &str) -> String {
    format!("'{}'", l.replace('\\', "\\\\").replace('\'', "''"))
}

/// Parameters and SQL for `scoring(doc, lexemes)`: `where` and `score`.
fn scoring(ps: &mut Ps, doc: &str, lexemes: &[String]) -> (String, String) {
    let any_text = lexemes.iter().map(|l| quote(l)).collect::<Vec<_>>().join(" | ");
    let any = format!("{}::text::tsquery", ps.add(any_text.clone()));
    let covered = lexemes
        .iter()
        .map(|l| format!("({doc} @@ {}::text::tsquery)::int", ps.add(quote(l))))
        .collect::<Vec<_>>()
        .join(" + ");
    let any2 = format!("{}::text::tsquery", ps.add(any_text));
    let n = lexemes.len();
    (
        format!("{doc} @@ {any}"),
        format!("(({covered})::float8 / {n}::float8 + 0.5 * ts_rank({doc}, {any2}, 32))"),
    )
}

async fn question_lexemes(ctx: &Ctx<'_>, query: &str) -> R<Vec<String>> {
    let rows = query_c(ctx, "select unnest(tsvector_to_array(to_tsvector('english'::regconfig, $1::text))) as w", &[&query]).await?;
    Ok(rows.iter().map(|r| r.get::<_, String>(0)).take(MAX_LEXEMES).collect())
}

async fn search_products(ctx: &Ctx<'_>, store: uuid::Uuid, lexemes: &[String]) -> R<Vec<Found>> {
    let mut ps = Ps::new();
    let st = ps.add(store);
    let doc = r#"product_search_doc("product"."title", "product"."vendor", "product"."product_type", "product"."tags", "product"."description")"#;
    let (wh, score) = scoring(&mut ps, doc, lexemes);
    let sql = format!(
        r#"select "product"."id", "product"."title", "product"."handle", "product"."description", {score} from "product" where ("product"."store_id" = {st} and "product"."status" = 'active' and "product"."is_gift_card" = false and "product"."is_system_test" = false and {wh}) order by {score} desc limit {CANDIDATES}"#
    );
    let rows = query_c(ctx, &sql, &ps.refs()).await?;
    let mut out = Vec::new();
    for r in rows {
        let id: uuid::Uuid = r.get(0);
        let handle: String = r.get(2);
        let desc: Option<Value> = r.get(3);
        out.push(Found {
            kind: "product",
            title: r.get(1),
            body: rich_text_to_text(desc.as_ref().unwrap_or(&Value::Null))?,
            handle: Some(handle),
            admin_path: format!("/products/{id}"),
            score: r.get(4),
        });
    }
    Ok(out)
}

async fn search_pages(ctx: &Ctx<'_>, store: uuid::Uuid, lexemes: &[String], policies: bool) -> R<Vec<Found>> {
    let mut ps = Ps::new();
    let st = ps.add(store);
    let doc = r#"search_doc("page"."title", search_rich_text("page"."body"))"#;
    let (wh, score) = scoring(&mut ps, doc, lexemes);
    let handles = POLICY_HANDLES.iter().map(|h| format!("'{h}'")).collect::<Vec<_>>().join(", ");
    let in_policies = if policies { format!(r#""page"."handle" in ({handles})"#) } else { format!(r#""page"."handle" not in ({handles})"#) };
    let sql = format!(
        r#"select "page"."id", "page"."title", "page"."handle", "page"."body", {score} from "page" where ("page"."store_id" = {st} and "page"."published_at" is not null and {in_policies} and {wh}) order by {score} desc limit {CANDIDATES}"#
    );
    let rows = query_c(ctx, &sql, &ps.refs()).await?;
    let mut out = Vec::new();
    for r in rows {
        let id: uuid::Uuid = r.get(0);
        let handle: String = r.get(2);
        let body: Option<Value> = r.get(3);
        out.push(Found {
            kind: if policies { "policy" } else { "page" },
            title: r.get(1),
            body: rich_text_to_text(body.as_ref().unwrap_or(&Value::Null))?,
            handle: None,
            admin_path: if policies { format!("/settings/policies/{handle}") } else { format!("/online-store/pages/{id}") },
            score: r.get(4),
        });
    }
    Ok(out)
}

async fn search_articles(ctx: &Ctx<'_>, store: uuid::Uuid, lexemes: &[String], now: DateTime<Utc>) -> R<Vec<Found>> {
    let mut ps = Ps::new();
    let st = ps.add(store);
    let doc = r#"article_search_doc("article"."title", "article"."tags", "article"."excerpt", "article"."body")"#;
    let (wh, score) = scoring(&mut ps, doc, lexemes);
    let at = ps.add(now);
    let sql = format!(
        r#"select "article"."id", "article"."title", "article"."handle", "blog"."handle", "article"."excerpt", "article"."body", {score} from "article" inner join "blog" on "blog"."id" = "article"."blog_id" where ("article"."store_id" = {st} and ("article"."status" = 'published' or ("article"."status" = 'scheduled' and "article"."published_at" <= {at})) and {wh}) order by {score} desc limit {CANDIDATES}"#
    );
    let rows = query_c(ctx, &sql, &ps.refs()).await?;
    let mut out = Vec::new();
    for r in rows {
        let id: uuid::Uuid = r.get(0);
        let excerpt: Option<String> = r.get(4);
        let body: Option<Value> = r.get(5);
        let parts: Vec<String> = [excerpt.unwrap_or_default(), rich_text_to_text(body.as_ref().unwrap_or(&Value::Null))?].into_iter().filter(|s| !s.is_empty()).collect();
        out.push(Found { kind: "article", title: r.get(1), body: parts.join("\n"), handle: None, admin_path: format!("/content/blog-posts/{id}"), score: r.get(6) });
    }
    Ok(out)
}

async fn search_knowledge(ctx: &Ctx<'_>, store: uuid::Uuid, lexemes: &[String]) -> R<Vec<Found>> {
    let mut ps = Ps::new();
    let st = ps.add(store);
    let doc = r#"search_doc("inbox_knowledge"."title", "inbox_knowledge"."answer")"#;
    let (wh, score) = scoring(&mut ps, doc, lexemes);
    let sql = format!(
        r#"select "inbox_knowledge"."id", "inbox_knowledge"."title", "inbox_knowledge"."answer", {score} from "inbox_knowledge" where ("inbox_knowledge"."store_id" = {st} and "inbox_knowledge"."published" = true and {wh}) order by {score} desc limit {CANDIDATES}"#
    );
    let rows = query_c(ctx, &sql, &ps.refs()).await?;
    let mut found: Vec<Found> = rows
        .iter()
        .map(|r| Found { kind: "knowledge", title: r.get(1), body: r.get(2), handle: None, admin_path: "/sales-channels/inbox/knowledge".into(), score: r.get(3) })
        .collect();
    let prefs = query_opt_c(ctx, r#"select "store"."preferences" from "store" where "store"."id" = $1"#, &[&store]).await?.and_then(|r| r.get::<_, Option<Value>>(0));
    let facts = published_fact_entries(prefs.as_ref());
    if facts.is_empty() {
        return Ok(found);
    }
    let mut ps = Ps::new();
    let arr = ps.add(Value::Array(facts.iter().map(|(t, a)| json!({ "title": t, "answer": a })).collect()));
    let (wh, score) = scoring(&mut ps, "search_doc(f.title, f.answer)", lexemes);
    let sql = format!(
        "\n    select (f.n - 1)::int as n, {score} as score\n    from (\n      select e.v ->> 'title' as title, e.v ->> 'answer' as answer, e.n\n      from jsonb_array_elements({arr}::jsonb) with ordinality as e(v, n)\n    ) f\n    where {wh}"
    );
    let ranked = query_c(ctx, &sql, &ps.refs()).await?;
    for r in ranked {
        let n: i32 = r.get(0);
        let Some((title, answer)) = usize::try_from(n).ok().and_then(|i| facts.get(i)) else { continue };
        found.push(Found {
            kind: "knowledge",
            title: title.clone(),
            body: answer.clone(),
            handle: None,
            admin_path: "/sales-channels/agentic/knowledge".into(),
            score: r.get(1),
        });
    }
    Ok(found)
}

async fn search_replies(ctx: &Ctx<'_>, store: uuid::Uuid, lexemes: &[String], exclude: Option<uuid::Uuid>) -> R<Vec<Found>> {
    let mut ps = Ps::new();
    let st = ps.add(store);
    let (wh, score) = scoring(&mut ps, r#"to_tsvector('english'::regconfig, "inbox_message"."body")"#, lexemes);
    // `excludeConversationId` (Inbox AI help: the open chat is left out).
    let skip = match exclude {
        Some(c) => format!(r#"
        and "inbox_message"."conversation_id" <> {}"#, ps.add(c)),
        None => String::new(),
    };
    let limit = CANDIDATES * 3;
    let sql = format!(
        r#"
    select distinct on (q.conversation_id) q.conversation_id, q.body as question, r.body as reply, q.score
    from (
      select "inbox_message"."id" as id, "inbox_message"."conversation_id" as conversation_id, "inbox_message"."body" as body, {score} as score
      from "inbox_message"
      where "inbox_message"."store_id" = {st}
        and "inbox_message"."sender" = 'shopper' and "inbox_message"."kind" = 'text'
        and {wh}{skip}
      order by score desc, "inbox_message"."id" desc
      limit {limit}
    ) q
    join lateral (
      select r.body from "inbox_message" r
      where r.store_id = {st} and r.conversation_id = q.conversation_id
        and r.sender = 'staff' and r.kind = 'text' and r.id > q.id
        and btrim(r.body) <> ''
      order by r.id asc limit 1
    ) r on true
    order by q.conversation_id, q.score desc"#
    );
    let rows = query_c(ctx, &sql, &ps.refs()).await?;
    Ok(rows
        .iter()
        .map(|r| {
            let conv: uuid::Uuid = r.get(0);
            let question: String = r.get(1);
            let reply: String = r.get(2);
            Found {
                kind: "reply",
                title: js_head(&scrub_contact(&question), 200),
                body: scrub_contact(&reply),
                handle: None,
                admin_path: format!("/sales-channels/inbox/conversations?id={conv}"),
                score: r.get(3),
            }
        })
        .collect())
}

/// `rankHits(hits, limit, perKind)`: weighted best first (stable), at most `per_kind` a kind.
fn rank_hits(hits: Vec<Found>, limit: usize, per_kind: usize) -> Vec<Found> {
    let mut weighted: Vec<(f64, Found)> = hits.into_iter().map(|h| (h.score * kind_weight(h.kind), h)).collect();
    weighted.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut per: Vec<(&'static str, usize)> = Vec::new();
    let mut out = Vec::new();
    for (_, h) in weighted {
        let n = per.iter().find(|(k, _)| *k == h.kind).map(|(_, n)| *n).unwrap_or(0);
        if n >= per_kind {
            continue;
        }
        if let Some(e) = per.iter_mut().find(|(k, _)| *k == h.kind) {
            e.1 += 1;
        } else {
            per.push((h.kind, 1));
        }
        out.push(h);
        if out.len() >= limit {
            break;
        }
    }
    out
}

pub(super) struct Hit {
    pub(super) kind: &'static str,
    pub(super) title: String,
    pub(super) text: String,
    handle: Option<String>,
    pub(super) admin_path: String,
}

/// `searchStore(ctx, query, { kinds, limit: 8 })`.
async fn search_store(ctx: &Ctx<'_>, env: &ToolEnv, query: &str, kinds: &[&str]) -> R<Vec<Hit>> {
    // `new Date()`: millisecond precision.
    let now_ms = env.now().timestamp_millis();
    let now = Utc.timestamp_millis_opt(now_ms).single().unwrap_or_else(Utc::now);
    search_store_with(ctx, env.store_id, now, query, kinds, 8, None).await
}

/// `searchStore(ctx, query, { kinds, limit, excludeConversationId })` (perKind 3). The Inbox AI
/// help calls it with every kind, limit 6 and the open chat left out.
pub(super) async fn search_store_with(ctx: &Ctx<'_>, store: uuid::Uuid, now: DateTime<Utc>, query: &str, kinds: &[&str], limit: usize, exclude: Option<uuid::Uuid>) -> R<Vec<Hit>> {
    let trimmed = js_trim(query);
    let text = js_head(trimmed, 500);
    if text.is_empty() {
        return Ok(vec![]);
    }
    let lexemes = question_lexemes(ctx, &text).await?;
    if lexemes.is_empty() {
        return Ok(vec![]);
    }
    let has = |k: &str| kinds.contains(&k);
    let mut found: Vec<Found> = Vec::new();
    if has("knowledge") {
        found.extend(search_knowledge(ctx, store, &lexemes).await?);
    }
    if has("policy") {
        found.extend(search_pages(ctx, store, &lexemes, true).await?);
    }
    if has("product") {
        found.extend(search_products(ctx, store, &lexemes).await?);
    }
    if has("page") {
        found.extend(search_pages(ctx, store, &lexemes, false).await?);
    }
    if has("article") {
        found.extend(search_articles(ctx, store, &lexemes, now).await?);
    }
    if has("reply") {
        found.extend(search_replies(ctx, store, &lexemes, exclude).await?);
    }
    Ok(rank_hits(found, limit, 3)
        .into_iter()
        .map(|h| {
            let text = if h.kind == "knowledge" || h.kind == "reply" { js_head(&h.body, 600) } else { search_snippet(&h.body, &lexemes, SNIPPET_MAX) };
            Hit { kind: h.kind, title: h.title, text, handle: h.handle, admin_path: h.admin_path }
        })
        .collect())
}

async fn store_search(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let query = input.get("query").and_then(Value::as_str).unwrap_or("");
    let asked: Vec<&str> = match input.get("kinds").and_then(Value::as_array) {
        Some(a) => a.iter().filter_map(Value::as_str).filter_map(|k| KINDS.iter().find(|x| **x == k).copied()).collect(),
        None => KINDS.to_vec(),
    };
    let allowed: Vec<&str> = asked.into_iter().filter(|k| *k != "reply" || env.read_inbox).collect();
    let hits = search_store(ctx, env, query, &allowed).await?;
    if hits.is_empty() {
        return Ok(json!({
            "facts": [fact("Store search", format!("nothing found for \"{query}\""))],
            "sources": [],
        }));
    }
    let facts: Vec<Value> = hits
        .iter()
        .map(|h| {
            let title = guard(env, &h.title, 160);
            let handle = match &h.handle {
                Some(x) if !x.is_empty() => format!(" [handle {x}]"),
                _ => String::new(),
            };
            let label = if h.kind == "reply" { format!("{} (shopper asked: {title})", kind_label("reply")) } else { format!("{}: {title}{handle}", kind_label(h.kind)) };
            fact(label, guard(env, &h.text, 600))
        })
        .collect();
    let sources: Vec<Value> = hits.iter().map(|h| json!({ "kind": h.kind, "title": guard(env, &h.title, 80), "href": h.admin_path })).collect();
    Ok(json!({ "facts": facts, "sources": sources }))
}

// ---- knowledge facts (sales-channels/knowledge.ts) --------------------------------------------

const KNOWLEDGE: [(&str, &str); 13] = [
    ("description", "About the store"),
    ("audience", "Who it is for"),
    ("founded", "Founded"),
    ("location", "Based in"),
    ("brands", "Brands sold"),
    ("categories", "What it sells"),
    ("values", "Brand values"),
    ("style", "Style"),
    ("shipping", "Shipping"),
    ("payments", "Payment options"),
    ("returns", "Returns"),
    ("support", "Customer support"),
    ("faq", "Frequently asked questions"),
];

struct KFact {
    text: String,
    tags: Vec<String>,
    faq: Vec<(String, String)>,
    published: bool,
}

/// A zod `z.string().trim()` with UTF-16 length bounds.
fn z_str(v: &Value, min: usize, max: usize) -> Option<String> {
    let s = js_trim(v.as_str()?);
    let n = u16len(s);
    (n >= min && n <= max).then(|| s.to_string())
}

/// `KnowledgeFactSchema.safeParse(v)`; None where the `.catch(undefined)` kicks in.
fn parse_kfact(v: &Value) -> Option<KFact> {
    let m = v.as_object()?;
    let text = match m.get("text") {
        None => String::new(),
        Some(t) => z_str(t, 0, 600)?,
    };
    let tags = match m.get("tags") {
        None => Vec::new(),
        Some(Value::Array(a)) if a.len() <= 12 => a.iter().map(|t| z_str(t, 1, 60)).collect::<Option<Vec<_>>>()?,
        Some(_) => return None,
    };
    let faq = match m.get("faq") {
        None => Vec::new(),
        Some(Value::Array(a)) if a.len() <= 8 => a
            .iter()
            .map(|f| {
                let o = f.as_object()?;
                Some((z_str(o.get("q")?, 1, 200)?, z_str(o.get("a")?, 1, 600)?))
            })
            .collect::<Option<Vec<_>>>()?,
        Some(_) => return None,
    };
    let published = matches!(m.get("published"), Some(Value::Bool(true)));
    Some(KFact { text, tags, faq, published })
}

/// `publishedFactEntries(ctx)`: `factEntries(parseAgentKnowledge(store.preferences))`.
pub(super) fn published_fact_entries(prefs: Option<&Value>) -> Vec<(String, String)> {
    let raw = match prefs {
        Some(Value::Object(p)) => p.get("agentKnowledge"),
        _ => None,
    };
    let facts = match raw {
        None | Some(Value::Null) => return vec![],
        Some(Value::Object(k)) => match k.get("facts") {
            Some(Value::Object(f)) => f,
            _ => return vec![],
        },
        Some(_) => return vec![],
    };
    let mut out = Vec::new();
    for (key, label) in KNOWLEDGE {
        let Some(f) = facts.get(key).and_then(parse_kfact) else { continue };
        let empty = js_trim(&f.text).is_empty() && f.tags.is_empty() && f.faq.is_empty();
        if empty || !f.published {
            continue;
        }
        if !f.faq.is_empty() {
            out.extend(f.faq.into_iter());
            continue;
        }
        let answer = if !f.tags.is_empty() { f.tags.join(", ") } else { f.text };
        if !answer.is_empty() {
            out.push((label.to_string(), answer));
        }
    }
    out
}

// ---- richTextToText (core blog/text.ts) -------------------------------------------------------

fn rich_text_to_text(body: &Value) -> R<String> {
    rich_text(body).map_err(|e| fallback(&e))
}

fn rich_text(body: &Value) -> Result<String, String> {
    match body {
        Value::Null => Ok(String::new()),
        Value::String(s) => {
            let trimmed = js_trim(s);
            if !trimmed.starts_with('{') {
                static HTMLISH: OnceLock<Regex> = OnceLock::new();
                let re = HTMLISH.get_or_init(|| Regex::new(r"<[A-Za-z!/]").expect("htmlish"));
                return if re.is_match(trimmed) { html_to_text(trimmed) } else { Ok(trimmed.to_string()) };
            }
            match serde_json::from_str::<Value>(trimmed) {
                Ok(v) => rich_text(&v),
                Err(_) => Ok(trimmed.to_string()),
            }
        }
        Value::Object(m) => {
            let Some(root) = m.get("root").filter(|r| truthy(Some(*r))) else { return Ok(String::new()) };
            const BLOCK_TYPES: [&str; 5] = ["paragraph", "heading", "quote", "listitem", "code"];
            fn walk(node: &Value, into: &mut Vec<String>, blocks: &mut Vec<String>) -> Result<(), String> {
                if let Some(Value::String(t)) = node.get("text") {
                    into.push(t.clone());
                }
                for child in children(node)? {
                    if child.is_null() {
                        return Err("rich text child is null (TS throws)".into());
                    }
                    let block = child.get("type").and_then(Value::as_str).is_some_and(|t| BLOCK_TYPES.contains(&t));
                    if block {
                        let mut inner = Vec::new();
                        walk(child, &mut inner, blocks)?;
                        let joined = inner.join("");
                        let line = js_trim(&joined);
                        if !line.is_empty() {
                            blocks.push(line.to_string());
                        }
                    } else {
                        walk(child, into, blocks)?;
                    }
                }
                Ok(())
            }
            let mut blocks = Vec::new();
            let mut loose = Vec::new();
            walk(root, &mut loose, &mut blocks)?;
            let joined = loose.join("");
            let tail = js_trim(&joined);
            if !tail.is_empty() {
                blocks.push(tail.to_string());
            }
            Ok(blocks.join("\n"))
        }
        _ => Ok(String::new()),
    }
}

fn html_to_text(html: &str) -> Result<String, String> {
    static RES: OnceLock<(Regex, Regex, Regex, Regex)> = OnceLock::new();
    let (scripts, blocks, tags, entities) = RES.get_or_init(|| {
        let (sc, st) = (ci("script"), ci("style"));
        (
            Regex::new(&format!(r"(?s)<{sc}[^>]*>.*?</{sc}>|<{st}[^>]*>.*?</{st}>")).expect("scripts"),
            Regex::new(&format!(
                r"</?(?:{}|{}|[hH][1-6]|{}|{}|{})(?-u:\b)[^>]*>",
                ci("p"),
                ci("div"),
                ci("li"),
                ci("blockquote"),
                ci("br")
            ))
            .expect("blocks"),
            Regex::new(r"<[^>]+>").expect("tags"),
            Regex::new(r"&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z]+);").expect("entities"),
        )
    });
    let a = scripts.replace_all(html, "");
    let b = blocks.replace_all(&a, regex::NoExpand("\n"));
    let c = tags.replace_all(&b, "");
    let mut out = String::with_capacity(c.len());
    let mut last = 0;
    for cap in entities.captures_iter(&c) {
        let whole = cap.get(0).expect("match");
        let code = cap.get(1).expect("code").as_str();
        out.push_str(&c[last..whole.start()]);
        last = whole.end();
        if !code.starts_with('#') {
            let rep = match code.to_ascii_lowercase().as_str() {
                "amp" => "&",
                "lt" => "<",
                "gt" => ">",
                "quot" => "\"",
                "apos" => "'",
                "nbsp" => " ",
                // `ENTITIES.constructor` is Object itself in JS: hand back rather than mimic.
                "constructor" => return Err("&constructor; entity (TS prints a function)".into()),
                _ => whole.as_str(),
            };
            out.push_str(rep);
            continue;
        }
        let hex = code.as_bytes().get(1).is_some_and(|b| *b == b'x' || *b == b'X');
        let digits = if hex { &code[2..] } else { &code[1..] };
        let mut n = 0f64;
        for ch in digits.chars() {
            n = n * if hex { 16.0 } else { 10.0 } + ch.to_digit(16).unwrap_or(0) as f64;
        }
        if !n.is_finite() {
            out.push_str(whole.as_str());
            continue;
        }
        if n > 1_114_111.0 {
            return Err("HTML entity past U+10FFFF (TS throws RangeError)".into());
        }
        match char::from_u32(n as u32) {
            Some(ch) => out.push(ch),
            None => return Err("HTML entity is a lone surrogate".into()),
        }
    }
    out.push_str(&c[last..]);
    Ok(out
        .split('\n')
        .map(|line| js_trim(&collapse_ws(line)).to_string())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

// ---- snippet.ts ---------------------------------------------------------------------------------

/// `wordMatches(word, lexeme)` on UTF-16 units.
fn word_matches(word: &[u16], lexeme: &[u16]) -> bool {
    if lexeme.len() <= 3 {
        return word == lexeme;
    }
    let k = 4.max(lexeme.len() - 1);
    word[..k.min(word.len())] == lexeme[..k.min(lexeme.len())]
}

fn line_score(line: &str, lexemes: &[Vec<u16>]) -> usize {
    static SPLIT: OnceLock<Regex> = OnceLock::new();
    let re = SPLIT.get_or_init(|| Regex::new(r"[^\p{L}\p{N}]+").expect("split"));
    let lower = line.to_lowercase();
    let words: Vec<Vec<u16>> = re.split(&lower).map(|w| w.encode_utf16().collect()).collect();
    lexemes.iter().filter(|l| words.iter().any(|w| word_matches(w, l))).count()
}

/// `line.split(/(?<=[.!?])\s+/)`.
fn split_sentences(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut prev: Option<char> = None;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if is_ws(c) && matches!(prev, Some('.' | '!' | '?')) {
            while chars.peek().is_some_and(|n| is_ws(*n)) {
                chars.next();
            }
            out.push(std::mem::take(&mut cur));
            prev = Some(' ');
            continue;
        }
        cur.push(c);
        prev = Some(c);
    }
    out.push(cur);
    out
}

fn pieces(text: &str) -> Vec<String> {
    static TAG: OnceLock<Regex> = OnceLock::new();
    let re = TAG.get_or_init(|| Regex::new(r"</?[A-Za-z][^>]*>").expect("tag"));
    let replaced = re.replace_all(text, regex::NoExpand("\n"));
    replaced
        .split('\n')
        .flat_map(|line| if u16len(line) > 240 { split_sentences(line) } else { vec![line.to_string()] })
        .map(|s| js_trim(&collapse_ws(&s)).to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn cut(text: &str, max: usize) -> String {
    let u: Vec<u16> = text.encode_utf16().collect();
    if u.len() <= max {
        return text.to_string();
    }
    let head = &u[..max - 3];
    let take = match head.iter().rposition(|&c| c == 0x20) {
        Some(space) if (space as f64) > max as f64 * 0.6 => &head[..space],
        _ => head,
    };
    format!("{}...", String::from_utf16_lossy(take))
}

/// `searchSnippet(text, lexemes, max)`.
fn search_snippet(text: &str, lexemes: &[String], max: usize) -> String {
    let all = pieces(text);
    if all.is_empty() {
        return String::new();
    }
    let lex: Vec<Vec<u16>> = lexemes.iter().map(|l| l.encode_utf16().collect()).collect();
    let mut ranked: Vec<(usize, usize, usize)> = all
        .iter()
        .enumerate()
        .map(|(i, line)| (i, line_score(line, &lex), u16len(line)))
        .filter(|x| x.1 > 0)
        .collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    if ranked.is_empty() {
        return cut(&all.join(" "), max.min(LEAD_MAX));
    }
    let mut picked: Vec<(usize, usize, usize)> = Vec::new();
    let mut used = 0usize;
    for x in ranked {
        if used + x.2 > max && !picked.is_empty() {
            continue;
        }
        picked.push(x);
        used += x.2 + 5;
        if used >= max {
            break;
        }
    }
    picked.sort_by_key(|x| x.0);
    let mut out = String::new();
    let mut last: i64 = -1;
    for x in picked {
        if !out.is_empty() {
            out.push_str(if x.0 as i64 == last + 1 { " " } else { " ... " });
        }
        out.push_str(&all[x.0]);
        last = x.0 as i64;
    }
    cut(&out, max)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrubs_contact() {
        assert_eq!(scrub_contact("mail a.b+c@x-y.co.in or call +91 98765 43210 now"), "mail [email hidden] or call [number hidden] now");
        assert_eq!(scrub_contact("order 12345 ok"), "order 12345 ok");
    }

    #[test]
    fn rich_text_html_and_lexical() {
        let html = json!("<p>Hello&nbsp;<b>there</b></p><script>x</script><li>A &amp; B &#x41;</li>");
        assert_eq!(rich_text(&html).unwrap(), "Hello there\nA & B A");
        let lex = json!({ "root": { "children": [
            { "type": "paragraph", "children": [{ "type": "text", "text": " One " }] },
            { "type": "listitem", "children": [{ "type": "text", "text": "Two" }] }
        ] } });
        assert_eq!(rich_text(&lex).unwrap(), "One\nTwo");
        assert_eq!(description_text(&lex).unwrap(), "One\n- Two");
    }

    #[test]
    fn snippet_picks_lines() {
        let text = "Intro line.\nWarranty is one year.\nShipping in 3 days.";
        assert_eq!(search_snippet(text, &["warranti".into()], 480), "Warranty is one year.");
        assert_eq!(cut(&"word ".repeat(100), 20), "word word word...");
    }

    #[test]
    fn sentences_split_after_stops() {
        assert_eq!(split_sentences("A. B!  C? D"), vec!["A.", "B!", "C?", "D"]);
    }

    #[test]
    fn gst_rounding() {
        assert_eq!(price_before_gst(11800, 18), 10000);
        assert_eq!(price_before_gst(999, 18), 847);
    }
}
