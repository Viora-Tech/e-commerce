//! Automatic collections re-sync (core `syncAutomaticCollections` + `collections/rules.ts`):
//! every active product with the facts a rule reads, each automatic collection's members
//! rewritten in catalogue order. [`load_rules`] reads and checks the rules *before* the caller
//! writes anything (a rule TS would choke on is a fallback); [`sync`] then rewrites members.
use super::{exec_c, query_c, R};
use crate::Ctx;
use serde_json::Value;

/// One condition, as stored. `field`/`op` unknown to the builder never match (like TS).
pub(super) struct Cond {
    field: String,
    op: String,
    value: String,
}

pub(super) struct Rules {
    id: uuid::Uuid,
    any: bool,
    conds: Vec<Cond>,
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `(value ?? '').trim().toLowerCase()`
fn text(v: Option<&str>) -> String {
    js_trim(v.unwrap_or("")).to_lowercase()
}

/// `Number(s)` for a string of digits, dots and minus signs only (what the rules strip down to).
fn js_number(s: &str) -> Option<f64> {
    if s.is_empty() {
        return Some(0.0);
    }
    let re = regex::Regex::new(r"^-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)$").expect("number regex");
    if !re.is_match(s) {
        return None;
    }
    s.parse::<f64>().ok().filter(|n| n.is_finite())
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

fn digits_only(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit() || *c == '.' || *c == '-').collect()
}

/// Rupees in the builder, paise in the data.
fn money(v: &str) -> Option<f64> {
    js_number(&digits_only(v)).map(|n| js_round(n * 100.0))
}

/// Whole numbers (stock units, grams); blank is no number.
fn count(v: &str) -> Option<f64> {
    if js_trim(v).is_empty() {
        return None;
    }
    js_number(&digits_only(v)).map(js_round)
}

fn matches_text(actual: &str, op: &str, expected: &str) -> bool {
    match op {
        "eq" => actual == expected,
        "neq" => actual != expected,
        "contains" => !expected.is_empty() && actual.contains(expected),
        "starts_with" => !expected.is_empty() && actual.starts_with(expected),
        _ => false,
    }
}

fn compare(actual: Option<f64>, op: &str, target: Option<f64>) -> bool {
    let (Some(a), Some(t)) = (actual, target) else { return false };
    match op {
        "gt" => a > t,
        "lt" => a < t,
        "eq" => a == t,
        _ => false,
    }
}

struct Facts {
    id: uuid::Uuid,
    title: String,
    product_type: Option<String>,
    vendor: Option<String>,
    tags: Vec<Option<String>>,
    price: Option<i64>,
    compare_at: Option<i64>,
    stock: i64,
    weight: Option<i64>,
    variant_titles: Vec<String>,
}

const NUMERIC: [&str; 4] = ["price", "compare_at", "stock", "weight"];

fn matches(p: &Facts, c: &Cond) -> bool {
    let expected = if NUMERIC.contains(&c.field.as_str()) { c.value.clone() } else { text(Some(&c.value)) };
    let op = c.op.as_str();
    match c.field.as_str() {
        "title" => matches_text(&text(Some(&p.title)), op, &expected),
        "type" => matches_text(&text(p.product_type.as_deref()), op, &expected),
        "vendor" => matches_text(&text(p.vendor.as_deref()), op, &expected),
        "tag" => {
            let has = p.tags.iter().any(|t| text(t.as_deref()) == expected);
            match op {
                "eq" => !expected.is_empty() && has,
                "neq" => !has,
                _ => false,
            }
        }
        "price" => compare(p.price.map(|n| n as f64), op, money(&expected)),
        "compare_at" => compare(p.compare_at.map(|n| n as f64), op, money(&expected)),
        "stock" => compare(Some(p.stock as f64), op, count(&expected)),
        "weight" => compare(p.weight.map(|n| n as f64), op, count(&expected)),
        "variant_title" => {
            let all: Vec<String> = p.variant_titles.iter().map(|t| text(Some(t))).collect();
            if op == "neq" {
                !all.contains(&expected)
            } else {
                all.iter().any(|t| matches_text(t, op, &expected))
            }
        }
        _ => false,
    }
}

/// `evaluateRules`: no usable condition means no members.
fn belongs(p: &Facts, r: &Rules) -> bool {
    let conds: Vec<&Cond> = r.conds.iter().filter(|c| !js_trim(&c.value).is_empty() || c.op == "neq").collect();
    if conds.is_empty() {
        return false;
    }
    if r.any {
        conds.iter().any(|c| matches(p, c))
    } else {
        conds.iter().all(|c| matches(p, c))
    }
}

/// A stored rule set in the shape TS reads without throwing; None when it would throw (null
/// rules, conditions not a list, a condition without a string value).
fn parse(id: uuid::Uuid, rules: &Value) -> Option<Rules> {
    let o = rules.as_object()?;
    let conds = o.get("conditions")?.as_array()?;
    let mut out = Vec::with_capacity(conds.len());
    for c in conds {
        let c = c.as_object()?;
        let value = c.get("value")?.as_str()?.to_string();
        let s = |k: &str| match c.get(k) {
            Some(Value::String(s)) => Some(s.clone()),
            None | Some(Value::Null) => Some(String::new()),
            // A number or object as field/op compares unequal to every name: never matches.
            Some(_) => Some("\u{0}".to_string()),
        };
        out.push(Cond { field: s("field")?, op: s("op")?, value });
    }
    Some(Rules { id, any: o.get("match").and_then(Value::as_str) == Some("any"), conds: out })
}

/// The store's automatic collections, checked. `Err(fallback)` when one would make TS throw.
pub(super) async fn load_rules(ctx: &Ctx<'_>) -> R<Vec<Rules>> {
    // rust-api-ok: collections of one store (RLS), a settings-sized table
    let rows = query_c(ctx, r#"select "id", "rules" from "collection" where "collection"."kind" = 'automatic'"#, &[]).await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let id: uuid::Uuid = r.get(0);
        let rules: Option<Value> = r.get(1);
        match rules.as_ref().and_then(|j| parse(id, j)) {
            Some(x) => out.push(x),
            None => return Err(super::Out::Fallback("automatic collection rules TS cannot read".into())),
        }
    }
    Ok(out)
}

/// `ruleProducts`: active products in catalogue order with their shown variants' facts.
async fn rule_products(ctx: &Ctx<'_>) -> R<Vec<Facts>> {
    // rust-api-ok: every active product of the store, as TS reads them for the rules
    let rows = query_c(
        ctx,
        r#"select "id", "title", "product_type", "vendor", "tags", "created_at", (select min(v.price_paise) from variant v where v.product_id = product.id and v.archived_at is null and v.hidden_on_store = false) from "product" where "product"."status" = $1 order by "product"."created_at" asc"#,
        &[&"active"],
    )
    .await?;
    // rust-api-ok: every shown variant of the store (the stock / compare-at / weight facts)
    let vrows = query_c(
        ctx,
        r#"select "variant"."product_id", "variant"."title", "variant"."mrp_paise", "variant"."weight_grams", "sellable_stock"."on_hand", "sellable_stock"."reserved" from "variant" left join (select "variant_id", sum("on_hand")::int as "on_hand", sum("reserved")::int as "reserved" from "inventory_level" where "inventory_level"."fulfils_online" = true group by "inventory_level"."variant_id") "sellable_stock" on "sellable_stock"."variant_id" = "variant"."id" where ("variant"."archived_at" is null and "variant"."hidden_on_store" = $1)"#,
        &[&false],
    )
    .await?;
    let mut by: std::collections::HashMap<uuid::Uuid, Vec<&tokio_postgres::Row>> = std::collections::HashMap::new();
    for v in &vrows {
        by.entry(v.get(0)).or_default().push(v);
    }
    let int = |r: &tokio_postgres::Row, i: usize| -> Option<i64> { r.get::<_, Option<i32>>(i).map(i64::from) };
    Ok(rows
        .iter()
        .map(|r| {
            let id: uuid::Uuid = r.get(0);
            let vs = by.get(&id).map(Vec::as_slice).unwrap_or(&[]);
            let least = |i: usize| vs.iter().filter_map(|v| int(v, i)).min();
            Facts {
                id,
                title: r.get(1),
                product_type: r.get(2),
                vendor: r.get(3),
                tags: r.get::<_, Option<Vec<Option<String>>>>(4).unwrap_or_default(),
                price: r.get::<_, Option<i32>>(6).map(i64::from),
                compare_at: least(2),
                stock: vs.iter().map(|v| int(v, 4).unwrap_or(0) - int(v, 5).unwrap_or(0)).sum(),
                weight: least(3),
                variant_titles: vs.iter().map(|v| v.get::<_, String>(1)).collect(),
            }
        })
        .collect())
}

/// `syncAutomaticCollections` with rules already read by [`load_rules`].
pub(super) async fn sync(ctx: &Ctx<'_>, rules: &[Rules]) -> R<()> {
    if rules.is_empty() {
        return Ok(());
    }
    let products = rule_products(ctx).await?;
    // Every collection's members in one go: delete them all, insert the new lists.
    let (mut cols, mut pids, mut pos) = (Vec::new(), Vec::new(), Vec::new());
    for r in rules {
        for (n, p) in products.iter().filter(|p| belongs(p, r)).enumerate() {
            cols.push(r.id);
            pids.push(p.id);
            pos.push(n as i32);
        }
    }
    let ids: Vec<uuid::Uuid> = rules.iter().map(|r| r.id).collect();
    exec_c(ctx, r#"delete from "collection_product" where "collection_product"."collection_id" = any($1)"#, &[&ids]).await?;
    if !cols.is_empty() {
        exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "collection_product" ("id", "store_id", "collection_id", "product_id", "position") select {}, $1, m.cid, m.pid, m.pos from unnest($2::uuid[], $3::uuid[], $4::int[]) with ordinality as m(cid, pid, pos, n) order by m.n"#,
                super::writes::NEW_ID_SQL
            ),
            &[&ctx.scope.member.store_id, &cols, &pids, &pos],
        )
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_like_js() {
        assert_eq!(money("₹5,000"), Some(500000.0));
        assert_eq!(money(""), Some(0.0));
        assert_eq!(money("abc"), Some(0.0));
        assert_eq!(money("1.2.3"), None);
        assert_eq!(money("-"), None);
        assert_eq!(money("0.005"), Some(1.0));
        assert_eq!(count(" "), None);
        assert_eq!(count("2.5"), Some(3.0));
        assert_eq!(count("-2.5"), Some(-2.0));
        assert_eq!(count("1."), Some(1.0));
        assert_eq!(count(".5"), Some(1.0));
    }
}

const FIELDS: [&str; 9] = ["title", "type", "vendor", "tag", "price", "compare_at", "stock", "weight", "variant_title"];
const OPS: [&str; 6] = ["eq", "neq", "contains", "starts_with", "gt", "lt"];

/// `CollectionRulesSchema` read like Zod (value trimmed, max 200 UTF-16 units); None = refused.
fn rules_input(v: Option<&Value>) -> Option<Rules> {
    let o = v?.as_object()?;
    let any = match o.get("match")?.as_str()? {
        "all" => false,
        "any" => true,
        _ => return None,
    };
    let list = o.get("conditions")?.as_array()?;
    if list.len() > 20 {
        return None;
    }
    let mut conds = Vec::with_capacity(list.len());
    for c in list {
        let c = c.as_object()?;
        let field = c.get("field")?.as_str().filter(|f| FIELDS.contains(f))?;
        let op = c.get("op")?.as_str().filter(|f| OPS.contains(f))?;
        let value = js_trim(c.get("value")?.as_str()?);
        if value.encode_utf16().count() > 200 {
            return None;
        }
        conds.push(Cond { field: field.into(), op: op.into(), value: value.into() });
    }
    Some(Rules { id: uuid::Uuid::nil(), any, conds })
}

/// `collections.preview` (`previewRules`): how many active products the unsaved rules match.
pub async fn preview(ctx: &Ctx<'_>, i: super::In) -> R<crate::rpc::V> {
    i.object(false)?;
    let rules = rules_input(i.raw().get("rules")).ok_or_else(|| super::bad_input("rules"))?;
    let products = rule_products(ctx).await?;
    Ok(crate::rpc::V::I(products.iter().filter(|p| belongs(p, &rules)).count() as i64))
}

/// For the ported writes (kit_writes_c): which collection these rules belong to, and whether a
/// condition reads stock (`syncStockCollections` re-syncs only those).
impl Rules {
    pub(super) fn id(&self) -> uuid::Uuid {
        self.id
    }
    pub(super) fn reads_stock(&self) -> bool {
        self.conds.iter().any(|c| c.field == "stock")
    }
}
