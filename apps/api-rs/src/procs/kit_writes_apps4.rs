//! Writes, apps group 4 (unswept): Quantity breaks deals. Saving (create or edit), pausing or
//! resuming, copying a deal, and starting or ending its A/B test. Each deal owns one automatic
//! product discount (`managed_by = 'quantity-breaks'`), written with the deal.
//!
//! The input programs (`in_qb_save`, `in_qb_start_test`) are core's `DealInputSchema` /
//! `StartTestSchema` without their refines; `deal_refines` checks them after the parse and a
//! refusal hands back (TS words its own 400). Going live onto another live deal's products is
//! refused with CONFLICT and the other deal named, as in TS (`findDealConflict`).
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_apps1::{ok_true, require};
use super::kit_writes_d::uid_at;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use uuid::Uuid;

const MANAGER: &str = "quantity-breaks";

fn not_found() -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, "Deal not found"))
}

fn test_state() -> Out {
    Out::Err(RpcError::new("CONFLICT", 409, "The test changed. Reload the page."))
}

async fn required(ctx: &Ctx<'_>) -> R<()> {
    require(ctx, "quantity-breaks", "Install the Quantity breaks app first").await.map(|_| ())
}

fn iso(at: DateTime<Utc>) -> String {
    at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn date_of(v: Option<&Value>) -> R<Option<DateTime<Utc>>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => DateTime::parse_from_rfc3339(s).map(|d| Some(d.with_timezone(&Utc))).map_err(|_| back("deal date")),
        Some(_) => Err(back("deal date")),
    }
}

/// The form's input, as `saveDeal` takes it.
#[derive(Clone)]
struct DealIn {
    name: String,
    title: String,
    applies_to: String,
    applies_to_ids: Vec<String>,
    together: bool,
    tiers: Vec<Value>,
    default_quantity: i64,
    starts_at: Option<DateTime<Utc>>,
    ends_at: Option<DateTime<Utc>>,
    status: String,
    gift: Value,
    addon: Value,
}

fn deal_in(v: &Value) -> R<DealIn> {
    let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| back(format!("deal {k}")));
    Ok(DealIn {
        name: s("name")?,
        title: s("title")?,
        applies_to: s("appliesTo")?,
        applies_to_ids: v.get("appliesToIds").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default(),
        together: v.get("together").and_then(Value::as_bool).unwrap_or(false),
        tiers: v.get("tiers").and_then(Value::as_array).cloned().unwrap_or_default(),
        default_quantity: v.get("defaultQuantity").and_then(Value::as_i64).ok_or_else(|| back("deal defaultQuantity"))?,
        starts_at: date_of(v.get("startsAt"))?,
        ends_at: date_of(v.get("endsAt"))?,
        status: s("status")?,
        gift: v.get("gift").cloned().unwrap_or(Value::Null),
        addon: v.get("addon").cloned().unwrap_or(Value::Null),
    })
}

fn num(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}

/// A tier's or add-on item's own refine: at most 100% off, a set price above zero.
fn money_ok(t: &Value) -> bool {
    let m = t.get("method").and_then(Value::as_str).unwrap_or_default();
    !(m == "percent" && num(t, "value") > 10_000.0) && !(m == "price" && num(t, "value") < 1.0)
}

fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// `DealInputSchema`'s refines (and its tiers' and add-on items'): true when every one passes.
fn deal_refines(d: &Value) -> R<bool> {
    let tiers = arr(d, "tiers");
    if !tiers.iter().all(money_ok) {
        return Ok(false);
    }
    let addon = d.get("addon").cloned().unwrap_or(Value::Null);
    let gift = d.get("gift").cloned().unwrap_or(Value::Null);
    if !arr(&addon, "items").iter().all(money_ok) {
        return Ok(false);
    }
    let qs: Vec<f64> = tiers.iter().map(|t| num(t, "quantity")).collect();
    let applies = d.get("appliesTo").and_then(Value::as_str).unwrap_or_default();
    let ids: Vec<&str> = arr(d, "appliesToIds").iter().filter_map(Value::as_str).collect();
    let own: HashSet<&str> = if applies == "products" { ids.iter().copied().collect() } else { HashSet::new() };
    for g in arr(&gift, "tiers") {
        if !qs.contains(&num(g, "quantity")) || g.get("productId").and_then(Value::as_str).is_some_and(|p| own.contains(p)) {
            return Ok(false);
        }
    }
    if gift.get("enabled").and_then(Value::as_bool) == Some(true) && arr(&gift, "tiers").is_empty() {
        return Ok(false);
    }
    if addon.get("enabled").and_then(Value::as_bool) == Some(true) && arr(&addon, "items").is_empty() {
        return Ok(false);
    }
    if arr(&addon, "items").iter().any(|a| a.get("productId").and_then(Value::as_str).is_some_and(|p| own.contains(p))) {
        return Ok(false);
    }
    if let Some(from) = addon.get("fromQuantity").and_then(Value::as_f64) {
        if !qs.contains(&from) {
            return Ok(false);
        }
    }
    if applies != "all" && ids.is_empty() {
        return Ok(false);
    }
    if qs.iter().enumerate().any(|(i, q)| qs.iter().position(|x| x == q) != Some(i)) {
        return Ok(false);
    }
    if tiers.iter().all(|t| num(t, "value") == 0.0) {
        return Ok(false);
    }
    if !qs.contains(&num(d, "defaultQuantity")) {
        return Ok(false);
    }
    if let (Some(s), Some(e)) = (date_of(d.get("startsAt"))?, date_of(d.get("endsAt"))?) {
        if e <= s {
            return Ok(false);
        }
    }
    Ok(true)
}

/// `discountTiers`: fewest items first, quantity, method and value only.
fn discount_tiers(tiers: &[Value]) -> Value {
    let mut t: Vec<&Value> = tiers.iter().collect();
    t.sort_by(|a, b| num(a, "quantity").partial_cmp(&num(b, "quantity")).unwrap_or(std::cmp::Ordering::Equal));
    Value::Array(t.into_iter().map(|x| json!({ "quantity": x.get("quantity"), "method": x.get("method"), "value": x.get("value") })).collect())
}

/// `tierTexts`: the words on each card, in the cards' order.
fn tier_texts(tiers: &[Value]) -> Value {
    Value::Array(tiers.iter().map(|x| json!({ "quantity": x.get("quantity"), "name": x.get("name"), "label": x.get("label"), "badge": x.get("badge") })).collect())
}

/// `dealTiers(tiers, texts)`: stored prices and words as one list, in the merchant's order.
fn deal_tiers(tiers: &[Value], texts: &[Value]) -> Vec<Value> {
    let at = |q: Option<&Value>| -> i64 { texts.iter().position(|t| t.get("quantity").and_then(Value::as_f64) == q.and_then(Value::as_f64)).map_or(-1, |i| i as i64) };
    let mut t: Vec<&Value> = tiers.iter().collect();
    t.sort_by_key(|x| at(x.get("quantity")));
    t.into_iter()
        .map(|x| {
            let w = usize::try_from(at(x.get("quantity"))).ok().and_then(|i| texts.get(i));
            let mut o = x.as_object().cloned().unwrap_or_default();
            for k in ["name", "label", "badge"] {
                o.insert(k.into(), w.and_then(|w| w.get(k)).filter(|v| !v.is_null()).cloned().unwrap_or(json!("")));
            }
            Value::Object(o)
        })
        .collect()
}

fn dedup(ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for x in ids {
        if !out.contains(x) {
            out.push(x.clone());
        }
    }
    out
}

/// A stored deal (`getDeal`'s record, the parts the writes use).
struct DealRec {
    discount_id: Uuid,
    input: DealIn,
    paused: bool,
    ab_test: Value,
}

async fn get_deal(ctx: &Ctx<'_>, id: &Uuid) -> R<DealRec> {
    let Some(r) = query_opt_c(
        ctx,
        r#"select "discount"."id", "quantity_break_deal"."name", "discount"."title", "discount"."applies_to", "discount"."applies_to_ids", "discount"."tier_count_mode", "discount"."tiers", "quantity_break_deal"."tier_texts", "quantity_break_deal"."default_quantity", "discount"."starts_at", "discount"."ends_at", "discount"."status", "quantity_break_deal"."gift", "quantity_break_deal"."addon", "quantity_break_deal"."ab_test"
           from "quantity_break_deal" inner join "discount" on "discount"."id" = "quantity_break_deal"."discount_id" where "quantity_break_deal"."id" = $1"#,
        &[id],
    )
    .await?
    else {
        return Err(not_found());
    };
    let ids: Value = r.get(4);
    let tiers: Option<Value> = r.get(6);
    let texts: Value = r.get(7);
    let status: String = r.get(11);
    let tiers = deal_tiers(tiers.as_ref().and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]), texts.as_array().map(Vec::as_slice).unwrap_or(&[]));
    Ok(DealRec {
        discount_id: r.get(0),
        paused: status != "active",
        input: DealIn {
            name: r.get(1),
            title: r.get(2),
            applies_to: r.get(3),
            applies_to_ids: ids.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default(),
            together: r.get::<_, Option<String>>(5).as_deref() == Some("together"),
            tiers,
            default_quantity: i64::from(r.get::<_, i32>(8)),
            starts_at: r.get(9),
            ends_at: r.get(10),
            status,
            gift: r.get::<_, Option<Value>>(12).unwrap_or(Value::Null),
            addon: r.get::<_, Option<Value>>(13).unwrap_or(Value::Null),
        },
        ab_test: r.get::<_, Option<Value>>(14).unwrap_or(Value::Null),
    })
}

/// The products a deal covers; None for the whole shop.
async fn products_of(ctx: &Ctx<'_>, applies_to: &str, ids: &[String]) -> R<Option<HashSet<String>>> {
    match applies_to {
        "all" => Ok(None),
        "products" => Ok(Some(ids.iter().cloned().collect())),
        _ => {
            if ids.is_empty() {
                return Ok(Some(HashSet::new()));
            }
            let uuids: Vec<Uuid> = ids.iter().filter_map(|x| Uuid::parse_str(x).ok()).collect();
            let rows = query_c(ctx, r#"select "product_id" from "collection_product" where "collection_product"."collection_id" = any($1)"#, &[&uuids]).await?;
            Ok(Some(rows.iter().map(|r| r.get::<_, Uuid>(0).to_string()).collect()))
        }
    }
}

/// `assertNoOverlap`: a live deal may not share a product with another live deal in the same days.
async fn assert_no_overlap(ctx: &Ctx<'_>, d: &DealIn, id: Option<Uuid>) -> R<()> {
    if d.status != "active" {
        return Ok(());
    }
    let rows = query_c(
        ctx,
        r#"select "quantity_break_deal"."id", "quantity_break_deal"."name", "discount"."applies_to", "discount"."applies_to_ids", "discount"."starts_at", "discount"."ends_at"
           from "quantity_break_deal" inner join "discount" on "discount"."id" = "quantity_break_deal"."discount_id"
           where ("discount"."status" = 'active' and ("discount"."ends_at" is null or "discount"."ends_at" > $1)) order by "quantity_break_deal"."created_at""#,
        &[&now()],
    )
    .await?;
    let starts = |s: Option<DateTime<Utc>>| s.map_or(i64::MIN, |x| x.timestamp_millis());
    let ends = |e: Option<DateTime<Utc>>| e.map_or(i64::MAX, |x| x.timestamp_millis());
    let others: Vec<_> = rows
        .iter()
        .filter(|r| Some(r.get::<_, Uuid>(0)) != id)
        .filter(|r| {
            let (s, e): (Option<DateTime<Utc>>, Option<DateTime<Utc>>) = (r.get(4), r.get(5));
            starts(s) < ends(d.ends_at) && starts(d.starts_at) < ends(e)
        })
        .collect();
    if others.is_empty() {
        return Ok(());
    }
    let mine = products_of(ctx, &d.applies_to, &d.applies_to_ids).await?;
    for o in others {
        let ids: Value = o.get(3);
        let theirs_ids: Vec<String> = ids.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
        let theirs = products_of(ctx, &o.get::<_, String>(2), &theirs_ids).await?;
        let (other_id, name): (Uuid, String) = (o.get(0), o.get(1));
        let shared: Option<usize> = match (&mine, &theirs) {
            (Some(m), Some(t)) => {
                let n = m.iter().filter(|x| t.contains(*x)).count();
                if n == 0 {
                    continue;
                }
                Some(n)
            }
            _ => {
                let none = mine.as_ref().is_some_and(HashSet::is_empty) || theirs.as_ref().is_some_and(HashSet::is_empty);
                if none {
                    continue;
                }
                None
            }
        };
        let some = match shared {
            None => "products".to_string(),
            Some(1) => "1 product".to_string(),
            Some(n) => format!("{n} products"),
        };
        let msg = format!("\"{name}\" is already live on {some} in this deal");
        return Err(Out::Err(RpcError::new("CONFLICT", 409, &msg).with_data(json!({ "conflict": { "dealId": other_id.to_string(), "name": name, "products": shared } }))));
    }
    Ok(())
}

/// `saveDeal`: the deal and its discount together; a new deal when `id` is None.
async fn save_deal(ctx: &Ctx<'_>, d: &DealIn, id: Option<Uuid>) -> R<Uuid> {
    let at = now();
    let texts = tier_texts(&d.tiers);
    let tiers = discount_tiers(&d.tiers);
    let ids = Value::from(if d.applies_to == "all" { Vec::new() } else { dedup(&d.applies_to_ids) });
    let mode = if d.together { "together" } else { "per_product" };
    let combines = json!({ "products": true, "order": true, "shipping": true });
    let gift = (!d.gift.is_null()).then(|| d.gift.clone());
    let addon = (!d.addon.is_null()).then(|| d.addon.clone());
    let dq = d.default_quantity as i32;
    if let Some(id) = id {
        let current = get_deal(ctx, &id).await?;
        assert_no_overlap(ctx, d, Some(id)).await?;
        exec_c(
            ctx,
            r#"update "discount" set "title" = $1, "type" = 'products', "kind" = 'automatic', "code" = null, "method" = 'percent', "value" = 0, "applies_to" = $2, "applies_to_ids" = $3, "tiers" = $4, "tier_count_mode" = $5, "combines_with" = $6, "starts_at" = $7, "ends_at" = $8, "status" = $9, "managed_by" = $10, "updated_at" = $11 where "discount"."id" = $12"#,
            &[&d.title, &d.applies_to, &ids, &tiers, &mode, &combines, &d.starts_at, &d.ends_at, &d.status, &MANAGER, &at, &current.discount_id],
        )
        .await?;
        exec_c(
            ctx,
            r#"update "quantity_break_deal" set "name" = $1, "tier_texts" = $2, "default_quantity" = $3, "gift" = $4, "addon" = $5, "updated_at" = $6 where "quantity_break_deal"."id" = $7"#,
            &[&d.name, &texts, &dq, &gift, &addon, &at, &id],
        )
        .await?;
        return Ok(id);
    }
    assert_no_overlap(ctx, d, None).await?;
    let disc: Uuid = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "discount" ("id", "store_id", "title", "type", "kind", "code", "method", "value", "applies_to", "applies_to_ids", "tiers", "tier_count_mode", "combines_with", "starts_at", "ends_at", "status", "managed_by") values ({NEW_ID_SQL}, $1, $2, 'products', 'automatic', null, 'percent', 0, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning "id""#
        ),
        &[&ctx.scope.member.store_id, &d.title, &d.applies_to, &ids, &tiers, &mode, &combines, &d.starts_at, &d.ends_at, &d.status, &MANAGER],
    )
    .await?
    .get(0);
    let deal: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "quantity_break_deal" ("id", "store_id", "discount_id", "name", "tier_texts", "default_quantity", "gift", "addon", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8) returning "id""#),
        &[&ctx.scope.member.store_id, &disc, &d.name, &texts, &dq, &gift, &addon, &at],
    )
    .await?
    .get(0);
    Ok(deal)
}

fn id_out(id: Uuid) -> V {
    V::obj().set("id", id.to_string()).build()
}

/// `quantityBreaks.save`: create (no id) or save a deal.
pub async fn qb_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_qb_save"), &i)?;
    let deal = input.get("deal").cloned().unwrap_or(Value::Null);
    if !deal_refines(&deal)? {
        return Err(back("deal refused by DealInputSchema's refines (TS answers)"));
    }
    required(ctx).await?;
    let id = match input.get("id") {
        Some(_) => Some(uid_at(&input, "id")?),
        None => None,
    };
    let saved = save_deal(ctx, &deal_in(&deal)?, id).await?;
    let out = id_out(saved);
    record_change(ctx, "quantityBreaks.save", &i, &out).await;
    Ok(out)
}

/// `quantityBreaks.setLive` (`setDealLive`).
pub async fn qb_set_live(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_qb_set_live"), &i)?;
    required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let live = input.get("live").and_then(Value::as_bool).unwrap_or(false);
    let rec = get_deal(ctx, &id).await?;
    let mut d = rec.input;
    d.status = if live { "active" } else { "disabled" }.into();
    save_deal(ctx, &d, Some(id)).await?;
    let out = ok_true();
    record_change(ctx, "quantityBreaks.setLive", &i, &out).await;
    Ok(out)
}

/// `name.slice(0, 73)` in UTF-16 units; None when the cut splits a surrogate pair.
pub(super) fn js_slice(s: &str, max: usize) -> Option<String> {
    let mut units = 0usize;
    let mut out = String::new();
    for ch in s.chars() {
        let n = ch.len_utf16();
        if units + n > max {
            return if units < max { None } else { Some(out) };
        }
        units += n;
        out.push(ch);
    }
    Some(out)
}

/// `quantityBreaks.duplicate`: a paused copy named "<name> (copy)".
pub async fn qb_duplicate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let rec = get_deal(ctx, &id).await?;
    let mut d = rec.input;
    d.status = "disabled".into();
    d.name = format!("{} (copy)", js_slice(&d.name, 73).ok_or_else(|| back("name cut splits a surrogate pair"))?);
    let saved = save_deal(ctx, &d, None).await?;
    let out = id_out(saved);
    record_change(ctx, "quantityBreaks.duplicate", &i, &out).await;
    Ok(out)
}

async fn touch(ctx: &Ctx<'_>, id: &Uuid, ab: &Value) -> R<()> {
    exec_c(ctx, r#"update "quantity_break_deal" set "ab_test" = $1, "updated_at" = $2 where "quantity_break_deal"."id" = $3"#, &[ab, &now(), id]).await?;
    Ok(())
}

/// `quantityBreaks.startTest` (`startDealTest`): a new 50/50 test of the deal against `b`.
pub async fn qb_start_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_qb_start_test"), &i)?;
    let b_in = input.pointer("/test/b").cloned().unwrap_or(Value::Null);
    if !arr(&b_in, "tiers").iter().all(money_ok) {
        return Err(back("version B tier refused by its refine (TS answers)"));
    }
    required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let rec = get_deal(ctx, &id).await?;
    if rec.ab_test.get("status").and_then(Value::as_str) == Some("running") {
        return Err(test_state());
    }
    let b = if s_at(&b_in, "kind") == Some("none") {
        json!({ "kind": "none" })
    } else {
        let tiers: Vec<Value> = arr(&b_in, "tiers").iter().map(|t| json!({ "quantity": t.get("quantity"), "method": t.get("method"), "value": t.get("value") })).collect();
        json!({ "kind": "deal", "tiers": tiers, "gift": b_in.get("gift"), "addon": b_in.get("addon") })
    };
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let test_id: Uuid = query_one_c(ctx, &format!("select {NEW_ID_SQL}"), &[]).await?.get(0);
    let mut ab = Map::new();
    ab.insert("id".into(), json!(test_id.to_string()));
    ab.insert("status".into(), json!("running"));
    ab.insert("startedAt".into(), json!(iso(now())));
    ab.insert("endedAt".into(), Value::Null);
    ab.insert("metric".into(), input.pointer("/test/metric").cloned().unwrap_or(json!("revenue")));
    ab.insert("b".into(), b);
    ab.insert("kept".into(), Value::Null);
    touch(ctx, &id, &Value::Object(ab)).await?;
    let out = ok_true();
    record_change(ctx, "quantityBreaks.startTest", &i, &out).await;
    Ok(out)
}

/// `quantityBreaks.endTest` (`endDealTest`): keep A, or make B the deal for everyone.
pub async fn qb_end_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_qb_end_test"), &i)?;
    required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let keep = s_at(&input, "keep").unwrap_or("a").to_string();
    let rec = get_deal(ctx, &id).await?;
    let test = rec.ab_test.clone();
    if test.get("status").and_then(Value::as_str) != Some("running") {
        return Err(test_state());
    }
    if keep == "b" {
        let b = test.get("b").cloned().unwrap_or(Value::Null);
        let mut d = rec.input.clone();
        if s_at(&b, "kind") == Some("none") {
            d.status = "disabled".into();
        } else {
            let texts: Vec<Value> = rec.input.tiers.iter().map(|t| json!({ "quantity": t.get("quantity"), "name": t.get("name"), "label": t.get("label"), "badge": t.get("badge") })).collect();
            d.tiers = deal_tiers(arr(&b, "tiers"), &texts);
            let counts: Vec<i64> = d.tiers.iter().filter_map(|t| t.get("quantity").and_then(Value::as_i64)).collect();
            if !counts.contains(&d.default_quantity) {
                d.default_quantity = counts.first().copied().unwrap_or(1);
            }
            d.status = if rec.paused { "disabled" } else { "active" }.into();
            if b.get("gift").and_then(Value::as_bool) != Some(true) {
                d.gift = Value::Null;
            }
            if b.get("addon").and_then(Value::as_bool) != Some(true) {
                d.addon = Value::Null;
            }
        }
        save_deal(ctx, &d, Some(id)).await?;
    }
    let mut ab = test.as_object().cloned().unwrap_or_default();
    ab.insert("status".into(), json!("ended"));
    ab.insert("endedAt".into(), json!(iso(now())));
    ab.insert("kept".into(), json!(keep));
    touch(ctx, &id, &Value::Object(ab)).await?;
    let out = ok_true();
    record_change(ctx, "quantityBreaks.endTest", &i, &out).await;
    Ok(out)
}
