//! Writes, apps group 5 (unswept): the apps' own discount and coupon rows.
//!
//! - Cart drawer: `writeOwnedDiscounts` (each reward tier's, the upsell's, each bundle's and each
//!   quantity break's automatic discount, `managed_by = 'cart-upsell'`), used by Activate in
//!   group 3. Every input is built and checked against `DiscountInputSchema`'s rules before
//!   anything is written; one TS would refuse hands back.
//! - Affiliates: `programs.create`, `programs.save`, `setProgram`, `add`, `approve`,
//!   `decideCode`, `rotateCoupon`, and the coupon re-sync `programs.archive` does for each
//!   affiliate it moves (`setAffiliateProgram`). An affiliate's personal code is a discount row
//!   and `affiliate_code` rows; approving queues the "approved" email as an outbox row, as TS.
//!   Hand-backs: a missing default program (TS makes one on first use), `add` with blocklist
//!   rows but no `SETTINGS_SECRET`, slugs and codes
//!   that are not ASCII or run out of free names.
//! - Loyalty: `tiers.recalc` for points tiers (history row, customer tags; a move up writes the
//!   "tier unlocked" email row). A first move up onto a tier with a free reward (random code),
//!   spend tiers and a customer without a member row (random referral code) hand back.
use super::kit_writes_a::{back, now, parse_in, s_at, slugify};
use super::kit_writes_apps1::{ok_true, precondition, PUBLIC_AFFILIATE};
use super::kit_writes_apps4::js_slice;
use super::kit_writes_d::uid_at;
use super::kit_writes_f::not_found;
use super::mo_values::js_trim;
use super::writes::{record_change, NEW_ID_SQL};
use super::zparse::parse_or;
use super::{exec_c, kit, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use tokio_postgres::Row;
use uuid::Uuid;

const OWNER: &str = "cart-upsell";

fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn str_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// zod 4's `z.uuid()` pattern (versions 1-8, RFC variant, or the nil / max uuid).
fn zod_uuid(s: &str) -> bool {
    if s == "00000000-0000-0000-0000-000000000000" || s == "ffffffff-ffff-ffff-ffff-ffffffffffff" {
        return true;
    }
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    for (i, c) in b.iter().enumerate() {
        let ok = match i {
            8 | 13 | 18 | 23 => *c == b'-',
            14 => (b'1'..=b'8').contains(c),
            19 => matches!(c, b'8' | b'9' | b'a' | b'b' | b'A' | b'B'),
            _ => c.is_ascii_hexdigit(),
        };
        if !ok {
            return false;
        }
    }
    true
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

// ---- Cart drawer: writeOwnedDiscounts ---------------------------------------------------------

/// The fields every owned automatic discount shares (core's `ownedBase` / the tier base).
fn owned_base(title: &str) -> Map<String, Value> {
    let v = json!({
        "title": title, "kind": "automatic", "code": null, "minSubtotalPaise": null, "minQuantity": null,
        "goalBelow": null, "productValues": null, "bxgy": null, "combos": null, "shippingStates": [],
        "maxShippingPaise": null, "customerEligibility": "all", "eligibleIds": [],
        "combinesWith": { "products": true, "order": true, "shipping": true }, "usageLimit": null,
        "usagePerCustomer": null, "startsAt": null, "endsAt": null, "status": "active",
    });
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

fn with(mut m: Map<String, Value>, extra: Value) -> Value {
    if let Value::Object(e) = extra {
        for (k, v) in e {
            m.insert(k, v);
        }
    }
    Value::Object(m)
}

/// `tierGoalBelow`: with "highest tier only", the next higher tier's goal.
fn tier_goal_below(rewards: &Value, tier: &Value) -> Value {
    if str_of(rewards, "stacking") != "highest" {
        return Value::Null;
    }
    let g = tier.get("goal").and_then(Value::as_f64).unwrap_or(0.0);
    arr(rewards, "tiers")
        .iter()
        .filter_map(|t| t.get("goal").and_then(Value::as_f64))
        .filter(|x| *x > g)
        .fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.min(x))))
        .map_or(Value::Null, |x| json!(x as i64))
}

/// `tierDiscountInput`.
fn tier_input(tier: &Value, goal: &str, goal_below: Value) -> Option<Value> {
    let mut m = owned_base(str_of(tier, "label"));
    m.insert("minSubtotalPaise".into(), if goal == "amount" { tier["goal"].clone() } else { Value::Null });
    m.insert("minQuantity".into(), if goal == "quantity" { tier["goal"].clone() } else { Value::Null });
    m.insert("goalBelow".into(), goal_below);
    let r = tier.get("reward")?;
    let extra = match str_of(r, "kind") {
        "free_shipping" => json!({ "type": "shipping", "method": "free_shipping", "value": 0, "appliesTo": "all", "appliesToIds": [] }),
        "percent" => json!({ "type": "order", "method": "percent", "value": r["value"], "appliesTo": "all", "appliesToIds": [] }),
        "fixed" => json!({ "type": "order", "method": "fixed", "value": r["paise"], "appliesTo": "all", "appliesToIds": [] }),
        "gift" => json!({ "type": "gift", "method": "percent", "value": 10_000, "appliesTo": "products", "appliesToIds": [r["productId"]] }),
        _ => return None,
    };
    Some(with(m, extra))
}

/// `upsellDiscountInput`: null without a discount, manual mode or picks.
fn upsell_input(u: &Value) -> Option<Value> {
    let d = u.get("discount").filter(|d| !d.is_null())?;
    if str_of(u, "mode") != "manual" || arr(u, "productIds").is_empty() {
        return None;
    }
    let trigger = str_of(u, "trigger");
    let any_item = trigger == "all" || arr(u, "triggerIds").is_empty();
    let buys = if any_item {
        json!({ "appliesTo": "all", "ids": [], "kind": "quantity", "quantity": 1, "amountPaise": 0 })
    } else {
        json!({ "appliesTo": if trigger == "collections" { "collections" } else { "products" }, "ids": u["triggerIds"], "kind": "quantity", "quantity": 1, "amountPaise": 0 })
    };
    let title = str_of(u, "title");
    let mut m = owned_base(if title.is_empty() { "Cart upsell" } else { title });
    m.insert("type".into(), json!("bxgy"));
    m.insert("method".into(), d["method"].clone());
    m.insert("value".into(), d["value"].clone());
    m.insert("appliesTo".into(), json!("all"));
    m.insert("appliesToIds".into(), json!([]));
    m.insert("bxgy".into(), json!({ "buys": buys, "gets": { "appliesTo": "products", "ids": u["productIds"], "quantity": 1 }, "maxUsesPerOrder": null }));
    Some(Value::Object(m))
}

/// `bundleDiscountInput`: the product and its picks as one combo, or null.
fn bundle_input(b: &Value) -> Option<Value> {
    let d = b.get("discount").filter(|d| !d.is_null())?;
    let pid = str_of(b, "productId");
    if pid.is_empty() || arr(b, "itemIds").is_empty() {
        return None;
    }
    let mut ids: Vec<Value> = Vec::new();
    for id in std::iter::once(&Value::from(pid)).chain(arr(b, "itemIds").iter()) {
        if !ids.contains(id) {
            ids.push(id.clone());
        }
    }
    if ids.len() < 2 {
        return None;
    }
    let title = str_of(b, "title");
    let items: Vec<Value> = ids.into_iter().map(|id| json!({ "id": id, "quantity": 1 })).collect();
    Some(with(
        owned_base(if title.is_empty() { "Bundle" } else { title }),
        json!({ "type": "combo", "method": "percent", "value": 0, "appliesTo": "all", "appliesToIds": [], "combos": [{ "scope": "products", "items": items, "method": d["method"], "value": d["value"] }] }),
    ))
}

/// `breakDiscountInputs`: (tier index, input) for each tier with a percent, lowest quantity first.
fn break_inputs(o: &Value) -> Vec<(usize, Value)> {
    if arr(o, "productIds").is_empty() {
        return Vec::new();
    }
    let mut sorted: Vec<(usize, &Value)> = arr(o, "tiers").iter().enumerate().collect();
    sorted.sort_by(|a, b| {
        let q = |t: &Value| t.get("quantity").and_then(Value::as_f64).unwrap_or(0.0);
        q(a.1).partial_cmp(&q(b.1)).unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut out = Vec::new();
    for (i, (index, t)) in sorted.iter().enumerate() {
        if t.get("percent").and_then(Value::as_f64).unwrap_or(0.0) <= 0.0 {
            continue;
        }
        let next = sorted.get(i + 1).map_or(Value::Null, |n| n.1["quantity"].clone());
        let label = str_of(t, "label");
        let title = if label.is_empty() { str_of(o, "title") } else { label };
        out.push((
            *index,
            with(owned_base(title), json!({ "type": "products", "method": "percent", "value": t["percent"], "minQuantity": t["quantity"], "goalBelow": next, "appliesTo": "products", "appliesToIds": o["productIds"] })),
        ));
    }
    out
}

fn int_in(v: &Value, lo: i64, hi: i64) -> bool {
    v.as_i64().is_some_and(|n| (lo..=hi).contains(&n)) && v.as_f64().is_some_and(|f| f.fract() == 0.0)
}

fn null_or_int(v: &Value, lo: i64, hi: i64) -> bool {
    v.is_null() || int_in(v, lo, hi)
}

fn uuids(v: &Value, min: usize, max: usize) -> bool {
    v.as_array().is_some_and(|a| a.len() >= min && a.len() <= max && a.iter().all(|x| x.as_str().is_some_and(zod_uuid)))
}

/// `DiscountInputSchema.parse` of an owned input (its fields and every refine). False: TS throws.
fn owned_ok(d: &Value) -> bool {
    let title = js_trim(str_of(d, "title"));
    let n = utf16_len(title);
    if n == 0 || n > 120 {
        return false;
    }
    let ty = str_of(d, "type");
    let method = str_of(d, "method");
    let applies = str_of(d, "appliesTo");
    let value = &d["value"];
    if !matches!(method, "percent" | "fixed" | "free_shipping") || !matches!(applies, "all" | "products" | "collections") {
        return false;
    }
    if !int_in(value, 0, 100_000_000) || !null_or_int(&d["minSubtotalPaise"], 0, 1_000_000_000) || !null_or_int(&d["minQuantity"], 1, 10_000) || !null_or_int(&d["goalBelow"], 1, 1_000_000_000) {
        return false;
    }
    if !uuids(&d["appliesToIds"], 0, 500) {
        return false;
    }
    let ids_empty = arr(d, "appliesToIds").is_empty();
    // bxgy
    let bxgy = &d["bxgy"];
    if !bxgy.is_null() {
        let buys = &bxgy["buys"];
        let all = str_of(buys, "appliesTo") == "all";
        let ids_ok = if all { buys["ids"].as_array().is_some_and(Vec::is_empty) } else { matches!(str_of(buys, "appliesTo"), "products" | "collections") && uuids(&buys["ids"], 1, 500) };
        let gets = &bxgy["gets"];
        if !ids_ok || !matches!(str_of(buys, "kind"), "quantity" | "amount") || !int_in(&buys["quantity"], 0, 10_000) || !int_in(&buys["amountPaise"], 0, 1_000_000_000) {
            return false;
        }
        if !matches!(str_of(gets, "appliesTo"), "products" | "collections") || !uuids(&gets["ids"], 1, 500) || !int_in(&gets["quantity"], 1, 10_000) || !null_or_int(&bxgy["maxUsesPerOrder"], 1, 10_000) {
            return false;
        }
    }
    // combos (each with its own superRefine)
    let combos = &d["combos"];
    if !combos.is_null() {
        let Some(list) = combos.as_array() else { return false };
        if list.len() > 20 {
            return false;
        }
        for c in list {
            let items = arr(c, "items");
            if !matches!(str_of(c, "scope"), "products" | "variants") || items.is_empty() || items.len() > 20 {
                return false;
            }
            let mut seen = HashSet::new();
            for it in items {
                let Some(id) = it["id"].as_str().filter(|s| zod_uuid(s)) else { return false };
                if !int_in(&it["quantity"], 1, 1_000) || !seen.insert(id) {
                    return false;
                }
            }
            let cm = str_of(c, "method");
            if !matches!(cm, "price" | "percent" | "fixed") || !int_in(&c["value"], 0, 1_000_000_000) {
                return false;
            }
            let cv = c["value"].as_i64().unwrap_or(0);
            if (cm == "percent" && !(1..=10_000).contains(&cv)) || (cm != "percent" && cv < 1) {
                return false;
            }
        }
    }
    // superRefine
    let v = value.as_i64().unwrap_or(0);
    if ty != "combo" && ((method == "percent" && !(1..=10_000).contains(&v)) || (method == "fixed" && v < 1)) {
        return false;
    }
    if applies != "all" && ids_empty {
        return false;
    }
    // checkType
    if (ty == "shipping" && method != "free_shipping") || (ty != "shipping" && method == "free_shipping") {
        return false;
    }
    if (ty == "order" && applies != "all") || (ty == "products" && applies == "all") || (ty == "gift" && applies != "products") {
        return false;
    }
    if ty == "combo" && combos.as_array().map_or(true, Vec::is_empty) {
        return false;
    }
    if ty == "bxgy" {
        if bxgy.is_null() {
            return false;
        }
        let buys = &bxgy["buys"];
        let low = if str_of(buys, "kind") == "quantity" { buys["quantity"].as_i64().unwrap_or(0) < 1 } else { buys["amountPaise"].as_i64().unwrap_or(0) < 1 };
        if low {
            return false;
        }
    }
    if !d["minSubtotalPaise"].is_null() && !d["minQuantity"].is_null() {
        return false;
    }
    matches!(str_of(d, "status"), "active" | "disabled")
}

/// Where an owned discount's id goes back into the config.
enum Slot {
    Tier(usize),
    Upsell,
    Bundle(usize),
    Break(usize, usize),
}

/// The discounts publishing `draft` writes, in TS's order, each checked first. A refusal hands
/// back before anything is written.
pub(super) struct OwnedPlan(Vec<(Slot, Option<String>, Value)>);

pub(super) fn owned_plan(draft: &Value) -> R<OwnedPlan> {
    let on = |k: &str| arr(draft, "sections").iter().any(|s| str_of(s, "key") == k && s.get("enabled").and_then(Value::as_bool) == Some(true));
    let id_of = |v: &Value| v.get("discountId").and_then(Value::as_str).map(String::from);
    let mut plan = Vec::new();
    let rewards = draft.get("rewards").cloned().unwrap_or(Value::Null);
    let goal = str_of(&rewards, "goal");
    for (i, t) in arr(&rewards, "tiers").iter().enumerate() {
        let Some(Value::Object(mut input)) = tier_input(t, goal, tier_goal_below(&rewards, t)) else { return Err(back("reward tier input")) };
        input.insert("status".into(), json!(if on("rewards") { "active" } else { "disabled" }));
        plan.push((Slot::Tier(i), id_of(t), Value::Object(input)));
    }
    let upsells = draft.get("upsells").cloned().unwrap_or(Value::Null);
    if let Some(input) = upsell_input(&upsells).filter(|_| on("upsells")) {
        plan.push((Slot::Upsell, id_of(&upsells), input));
    }
    let offers = draft.get("productOffers").cloned().unwrap_or(Value::Null);
    for (i, b) in arr(&offers, "bundles").iter().enumerate() {
        if let Some(input) = bundle_input(b) {
            plan.push((Slot::Bundle(i), id_of(b), input));
        }
    }
    for (i, o) in arr(&offers, "breaks").iter().enumerate() {
        let inputs = break_inputs(o);
        for (j, t) in arr(o, "tiers").iter().enumerate() {
            if let Some((_, input)) = inputs.iter().find(|(x, _)| *x == j) {
                plan.push((Slot::Break(i, j), id_of(t), input.clone()));
            }
        }
    }
    if plan.iter().any(|(_, _, input)| !owned_ok(input)) {
        return Err(back("an owned discount input DiscountInputSchema refuses (TS throws)"));
    }
    Ok(OwnedPlan(plan))
}

/// `writeOwnedDiscounts`: updates the row an item had (when still the app's), else a new one;
/// returns the draft with the discount ids and the ids kept on.
pub(super) async fn write_owned(ctx: &Ctx<'_>, draft: &Value, plan: OwnedPlan) -> R<(Value, HashSet<String>)> {
    let owned: HashSet<String> = query_c(ctx, r#"select "id"::text from "discount" where "discount"."managed_by" = $1"#, &[&OWNER]).await?.iter().map(|r| r.get(0)).collect();
    let mut live = draft.clone();
    let mut keep = HashSet::new();
    for (slot, id, d) in plan.0 {
        let method = str_of(&d, "method");
        let applies = str_of(&d, "appliesTo");
        let ty = str_of(&d, "type");
        let title = js_trim(str_of(&d, "title")).to_string();
        let value = if method == "free_shipping" { 0 } else { d["value"].as_i64().unwrap_or(0) } as i32;
        let int = |k: &str| d[k].as_i64().map(|n| n as i32);
        let ids = if applies == "all" { json!([]) } else { d["appliesToIds"].clone() };
        let bxgy = if ty == "bxgy" { Some(d["bxgy"].clone()).filter(|v| !v.is_null()) } else { None };
        let combos = if ty == "combo" { Some(d["combos"].clone()).filter(|v| !v.is_null()) } else { None };
        let stacks = json!({ "products": true, "order": true, "shipping": true });
        let status = str_of(&d, "status").to_string();
        let at = now();
        let (min_sub, min_q, below) = (int("minSubtotalPaise"), int("minQuantity"), int("goalBelow"));
        let p: [&(dyn tokio_postgres::types::ToSql + Sync); 16] = [&ctx.scope.member.store_id, &title, &ty, &method, &value, &min_sub, &min_q, &below, &applies, &ids, &bxgy, &combos, &stacks, &status, &OWNER, &at];
        let out = match id.as_ref().filter(|i| owned.contains(*i)) {
            Some(i) => {
                let did: Uuid = i.parse().map_err(|_| back("discount id"))?;
                let mut q = p.to_vec();
                q.push(&did);
                exec_c(
                    ctx,
                    r#"update "discount" set "store_id" = $1, "title" = $2, "type" = $3, "kind" = 'automatic', "code" = null, "method" = $4, "value" = $5, "min_subtotal_paise" = $6, "min_quantity" = $7, "goal_below" = $8, "applies_to" = $9, "applies_to_ids" = $10, "product_values" = null, "bxgy" = $11, "combos" = $12, "shipping_states" = '[]'::jsonb, "max_shipping_paise" = null, "customer_eligibility" = 'all', "eligible_ids" = '[]'::jsonb, "combines_with" = $13, "usage_limit" = null, "usage_per_customer" = null, "starts_at" = null, "ends_at" = null, "status" = $14, "managed_by" = $15, "updated_at" = $16 where "discount"."id" = $17"#,
                    &q,
                )
                .await?;
                i.clone()
            }
            None => {
                let row = query_one_c(
                    ctx,
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    &format!(r#"insert into "discount" ("id", "store_id", "title", "type", "kind", "code", "method", "value", "min_subtotal_paise", "min_quantity", "goal_below", "applies_to", "applies_to_ids", "product_values", "bxgy", "combos", "shipping_states", "max_shipping_paise", "customer_eligibility", "eligible_ids", "combines_with", "usage_limit", "usage_per_customer", "starts_at", "ends_at", "status", "managed_by", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, 'automatic', null, $4, $5, $6, $7, $8, $9, $10, null, $11, $12, '[]'::jsonb, null, 'all', '[]'::jsonb, $13, null, null, null, null, $14, $15, $16) returning "id"::text"#),
                    &p,
                )
                .await?;
                row.get::<_, String>(0)
            }
        };
        if status == "active" {
            keep.insert(out.clone());
        }
        let target = match slot {
            Slot::Tier(i) => live.pointer_mut(&format!("/rewards/tiers/{i}")),
            Slot::Upsell => live.pointer_mut("/upsells"),
            Slot::Bundle(i) => live.pointer_mut(&format!("/productOffers/bundles/{i}")),
            Slot::Break(i, j) => live.pointer_mut(&format!("/productOffers/breaks/{i}/tiers/{j}")),
        };
        match target.and_then(Value::as_object_mut) {
            Some(o) => {
                o.insert("discountId".into(), Value::String(out));
            }
            None => return Err(back("config slot")),
        }
    }
    Ok((live, keep))
}

// ---- Affiliates: programs ----------------------------------------------------------------------

struct Prog {
    id: Uuid,
    is_default: bool,
    archived: bool,
    slug: String,
    rules: Value,
}

const PROG_COLS: &str = r#""id", "is_default", "archived_at" is not null, "slug", "rules""#;

fn prog(r: &Row) -> R<Prog> {
    let raw = r.get::<_, Option<Value>>(4).filter(|v| !v.is_null()).unwrap_or(json!({}));
    Ok(Prog { id: r.get(0), is_default: r.get(1), archived: r.get(2), slug: r.get(3), rules: parse_or(zprog!("program_rules"), &raw, &json!({})).map_err(back)? })
}

async fn get_program(ctx: &Ctx<'_>, id: &Uuid) -> R<Option<Prog>> {
    // rust-api-ok: PROG_COLS is a fixed column list
    match query_opt_c(ctx, &format!(r#"select {PROG_COLS} from "affiliate_program" where "affiliate_program"."id" = $1"#), &[id]).await? {
        Some(r) => Ok(Some(prog(&r)?)),
        None => Ok(None),
    }
}

async fn find_default(ctx: &Ctx<'_>) -> R<Option<Prog>> {
    // rust-api-ok: PROG_COLS is a fixed column list
    match query_opt_c(ctx, &format!(r#"select {PROG_COLS} from "affiliate_program" where ("affiliate_program"."store_id" = $1 and "affiliate_program"."is_default" = true)"#), &[&ctx.scope.member.store_id]).await? {
        Some(r) => Ok(Some(prog(&r)?)),
        None => Ok(None),
    }
}

/// `defaultProgram`: the store's default program, made on first use ("Default", slug from
/// `freeSlug('default')`, rules = `parseProgramRules(apps.settings.affiliates)`).
async fn default_program(ctx: &Ctx<'_>) -> R<Prog> {
    if let Some(p) = find_default(ctx).await? {
        return Ok(p);
    }
    // parseAppsSettings(store.apps) then appSettingsOf(.., 'affiliates')
    let raw = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let apps = parse_or(zprog!("apps_settings"), &raw, &json!({})).map_err(back)?;
    let entry = apps.get("settings").and_then(|s| s.get("affiliates")).cloned().filter(|v| !v.is_null()).unwrap_or(json!({}));
    let defaults = parse_or(zprog!("program_rules"), &json!({}), &json!({})).map_err(back)?;
    let rules = parse_or(zprog!("program_rules"), &entry, &defaults).map_err(back)?;
    let slug = free_slug(ctx, "default", None).await?;
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "affiliate_program" ("id", "store_id", "name", "slug", "is_default", "rules") values ({NEW_ID_SQL}, $1, 'Default', $2, true, $3) on conflict do nothing"#),
        &[&ctx.scope.member.store_id, &slug, &rules],
    )
    .await?;
    match find_default(ctx).await? {
        Some(p) => Ok(p),
        None => Err(back("default program not saved")),
    }
}

/// `programOf`: the affiliate's program, else the default.
async fn program_of(ctx: &Ctx<'_>, program_id: Option<Uuid>) -> R<Prog> {
    if let Some(p) = program_id {
        if let Some(found) = get_program(ctx, &p).await? {
            return Ok(found);
        }
    }
    default_program(ctx).await
}

/// `freeSlug`: `creators`, else `creators-2`...
async fn free_slug(ctx: &Ctx<'_>, wanted: &str, except: Option<&Uuid>) -> R<String> {
    let s = slugify(wanted).ok_or_else(|| back("non-ASCII program slug"))?;
    let cut: String = s.chars().take(32).collect();
    let base = match cut.trim_end_matches('-') {
        "" => "program".to_string(),
        b => b.to_string(),
    };
    for n in 1..200 {
        let slug = if n == 1 { base.clone() } else { format!("{base}-{n}") };
        let taken = match except {
            Some(id) => query_opt_c(ctx, r#"select "id" from "affiliate_program" where ("affiliate_program"."store_id" = $1 and "affiliate_program"."slug" = $2 and "affiliate_program"."id" <> $3)"#, &[&ctx.scope.member.store_id, &slug, id]).await?,
            None => query_opt_c(ctx, r#"select "id" from "affiliate_program" where ("affiliate_program"."store_id" = $1 and "affiliate_program"."slug" = $2)"#, &[&ctx.scope.member.store_id, &slug]).await?,
        };
        if taken.is_none() {
            return Ok(slug);
        }
    }
    Err(back("no free program slug (TS adds random letters)"))
}

/// `cleanRules`'s own check: a narrowed code must name at least one product or collection.
fn rules_ok(rules: &Value) -> R<()> {
    let c = &rules["coupon"];
    if c["enabled"] == json!(true) && str_of(c, "appliesTo") != "all" && coupon_targets(c).is_empty() {
        return Err(precondition("Pick the products or collections the code covers"));
    }
    Ok(())
}

/// `toProgram(row)`: the row with its rules parsed (as `programs.get` answers).
async fn program_answer(ctx: &Ctx<'_>, id: &Uuid) -> R<V> {
    let t = &super::tables::AFFILIATE_PROGRAM;
    // rust-api-ok: one row by id
    let r = query_one_c(ctx, &format!(r#"{} where "affiliate_program"."id" = $1"#, t.select()), &[id]).await?;
    let mut f = t.fields(&r);
    let raw = r.get::<_, Option<Value>>("rules").filter(|v| !v.is_null()).unwrap_or(json!({}));
    let rules = parse_or(zprog!("program_rules"), &raw, &json!({})).map_err(back)?;
    super::put(&mut f, "rules", V::J(rules));
    Ok(V::O(f))
}

/// `affiliates.programs.create` (`createProgram`).
pub async fn aff_program_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_program_create"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    default_program(ctx).await?;
    let name: String = js_trim(str_of(&input, "name")).chars().collect();
    let name = js_slice(&name, 80).ok_or_else(|| back("name"))?;
    if name.is_empty() {
        return Err(precondition("Give the program a name"));
    }
    let wanted = match s_at(&input, "slug") {
        Some(s) if !s.is_empty() => s.to_string(),
        _ => name.clone(),
    };
    let slug = free_slug(ctx, &wanted, None).await?;
    let rules = input.get("rules").cloned().unwrap_or(json!({}));
    rules_ok(&rules)?;
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "affiliate_program" ("id", "store_id", "name", "slug", "rules") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning "id""#),
        &[&ctx.scope.member.store_id, &name, &slug, &rules],
    )
    .await?;
    let out = program_answer(ctx, &row.get(0)).await?;
    record_change(ctx, "affiliates.programs.create", &i, &out).await;
    Ok(out)
}

/// The SQL filter for "affiliates of this program" (`$2`; the default's also take no program).
fn in_program(p: &Prog) -> &'static str {
    if p.is_default {
        r#"("affiliate"."program_id" = $2 or "affiliate"."program_id" is null)"#
    } else {
        r#""affiliate"."program_id" = $2"#
    }
}

/// `affiliates.programs.save` (`saveProgram`): name, link and rules; the program's codes follow.
pub async fn aff_program_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_program_save"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let Some(current) = get_program(ctx, &id).await? else { return Err(not_found("Program not found")) };
    let raw = s_at(&input, "slug").unwrap_or(&current.slug);
    let wanted = js_trim(raw);
    if !wanted.is_ascii() {
        return Err(back("non-ASCII slug (JS toLowerCase)"));
    }
    let wanted = wanted.to_ascii_lowercase();
    if !program_slug_ok(&wanted) {
        return Err(precondition("Use lower-case letters, numbers and dashes"));
    }
    let slug = free_slug(ctx, &wanted, Some(&id)).await?;
    if slug != wanted {
        return Err(precondition("Another program uses that link"));
    }
    let rules = input.get("rules").cloned().unwrap_or(json!({}));
    rules_ok(&rules)?;
    let name = js_slice(js_trim(str_of(&input, "name")), 80).ok_or_else(|| back("name"))?;
    if name.is_empty() {
        return Err(precondition("Give the program a name"));
    }
    exec_c(ctx, r#"update "affiliate_program" set "name" = $1, "slug" = $2, "rules" = $3, "updated_at" = $4 where "affiliate_program"."id" = $5"#, &[&name, &slug, &rules, &now(), &id]).await?;
    let coupon = rules["coupon"].clone();
    let filter = in_program(&current);
    if serde_json::to_string(&coupon).ok() != serde_json::to_string(&current.rules["coupon"]).ok() {
        // syncCouponValues
        let f = coupon_fields(&coupon);
        exec_c(
            ctx,
            // rust-api-ok: the program filter is one of two fixed fragments
            &format!(r#"update "discount" set "type" = $3, "method" = 'percent', "value" = $4, "applies_to" = $5, "applies_to_ids" = $6, "product_values" = $7, "updated_at" = $8 where "discount"."id" in (select "affiliate"."discount_id" from "affiliate" where "affiliate"."store_id" = $1 and {filter})"#),
            &[&ctx.scope.member.store_id, &id, &f.ty, &f.value, &f.applies_to, &f.ids, &f.pv, &now()],
        )
        .await?;
    }
    // syncProgramCoupons
    let enabled = coupon["enabled"] == json!(true);
    let extra = if enabled { r#" and ("affiliate"."status" = 'approved' and "affiliate"."coupon_code" is null)"# } else { "" };
    // rust-api-ok: fixed fragments; the program's affiliates, as syncProgramCoupons reads them
    let rows = query_c(ctx, &format!(r#"select {AFF_COLS} from "affiliate" where ("affiliate"."store_id" = $1 and {filter}{extra})"#), &[&ctx.scope.member.store_id, &id]).await?;
    for r in rows {
        let a = aff(&r);
        if !enabled && a.coupon_code.is_none() {
            continue;
        }
        sync_coupon(ctx, a, &coupon).await?;
    }
    let out = program_answer(ctx, &id).await?;
    record_change(ctx, "affiliates.programs.save", &i, &out).await;
    Ok(out)
}

/// `PROGRAM_SLUG`: `^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$`.
fn program_slug_ok(s: &str) -> bool {
    let b = s.as_bytes();
    let al = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    match b.len() {
        0 => false,
        1 => al(&b[0]),
        n if n <= 40 => al(&b[0]) && al(&b[n - 1]) && b[1..n - 1].iter().all(|c| al(c) || *c == b'-'),
        _ => false,
    }
}

// ---- Affiliates: codes -------------------------------------------------------------------------

const AFF_COLS: &str = r#""affiliate"."id", "affiliate"."code", "affiliate"."name", "affiliate"."status", "affiliate"."discount_id", "affiliate"."coupon_code", "affiliate"."program_id", "affiliate"."code_request""#;

struct Aff {
    id: Uuid,
    code: String,
    name: String,
    status: String,
    discount_id: Option<Uuid>,
    coupon_code: Option<String>,
    program_id: Option<Uuid>,
    code_request: Option<Value>,
}

fn aff(r: &Row) -> Aff {
    Aff { id: r.get(0), code: r.get(1), name: r.get(2), status: r.get(3), discount_id: r.get(4), coupon_code: r.get(5), program_id: r.get(6), code_request: r.get(7) }
}

async fn load_aff(ctx: &Ctx<'_>, id: &Uuid) -> R<Option<Aff>> {
    // rust-api-ok: AFF_COLS is a fixed column list
    Ok(query_opt_c(ctx, &format!(r#"select {AFF_COLS} from "affiliate" where "affiliate"."id" = $1"#), &[id]).await?.as_ref().map(aff))
}

async fn public_aff(ctx: &Ctx<'_>, id: &Uuid) -> R<V> {
    // rust-api-ok: PUBLIC_AFFILIATE is a fixed column list
    let r = query_one_c(ctx, &format!(r#"select {PUBLIC_AFFILIATE} from "affiliate" where "affiliate"."id" = $1"#), &[id]).await?;
    Ok(kit::obj(&r))
}

/// `couponTargets`: the coupon's rows of the kind its `appliesTo` names.
fn coupon_targets(c: &Value) -> Vec<&Value> {
    let kind = match str_of(c, "appliesTo") {
        "products" => "product",
        "collections" => "collection",
        _ => return Vec::new(),
    };
    arr(c, "targets").iter().filter(|t| str_of(t, "target") == kind).collect()
}

struct CouponFields {
    ty: &'static str,
    value: i32,
    applies_to: String,
    ids: Value,
    pv: Option<Value>,
}

/// `couponDiscountFields`.
fn coupon_fields(c: &Value) -> CouponFields {
    let bp = c["bp"].as_i64().unwrap_or(1000) as i32;
    let applies = str_of(c, "appliesTo");
    if applies == "all" || applies.is_empty() {
        return CouponFields { ty: "order", value: bp, applies_to: "all".into(), ids: json!([]), pv: None };
    }
    let rows = coupon_targets(c);
    let ids: Vec<Value> = rows.iter().map(|t| t["id"].clone()).collect();
    if applies == "collections" {
        return CouponFields { ty: "products", value: bp, applies_to: "collections".into(), ids: Value::Array(ids), pv: None };
    }
    let bps: Vec<i32> = rows.iter().map(|t| t["bp"].as_i64().unwrap_or(1000) as i32).collect();
    let mut pv = Map::new();
    for t in &rows {
        pv.insert(str_of(t, "id").to_string(), t["bp"].clone());
    }
    CouponFields { ty: "products", value: bps.iter().copied().max().unwrap_or(bp), applies_to: "products".into(), ids: Value::Array(ids), pv: Some(Value::Object(pv)) }
}

async fn set_coupon_fields(ctx: &Ctx<'_>, discount: &Uuid, c: &Value, active: bool, store_scoped: bool) -> R<Option<Row>> {
    let f = coupon_fields(c);
    let status = if active { ", \"status\" = 'active'" } else { "" };
    let store = if store_scoped { r#" and "discount"."store_id" = $8"# } else { "" };
    // rust-api-ok: fixed fragments
    let sql = format!(r#"update "discount" set "type" = $1, "method" = 'percent', "value" = $2, "applies_to" = $3, "applies_to_ids" = $4, "product_values" = $5{status}, "updated_at" = $6 where ("discount"."id" = $7{store}) returning "code""#);
    if store_scoped {
        query_opt_c(ctx, &sql, &[&f.ty, &f.value, &f.applies_to, &f.ids, &f.pv, &now(), discount, &ctx.scope.member.store_id]).await
    } else {
        query_opt_c(ctx, &sql, &[&f.ty, &f.value, &f.applies_to, &f.ids, &f.pv, &now(), discount]).await
    }
}

/// `recordCode`: a code in the affiliate's history (twice is a no-op).
async fn record_code(ctx: &Ctx<'_>, affiliate: &Uuid, kind: &str, code: &str, discount: Option<Uuid>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "affiliate_code" ("id", "store_id", "affiliate_id", "kind", "code", "discount_id") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5) on conflict do nothing"#),
        &[&ctx.scope.member.store_id, affiliate, &kind, &code, &discount],
    )
    .await
    .map(|_| ())
}

fn norm_code(s: &str) -> R<String> {
    let t = js_trim(s);
    if !t.is_ascii() {
        return Err(back("non-ASCII code (JS toUpperCase)"));
    }
    Ok(t.to_ascii_uppercase())
}

async fn update_aff(ctx: &Ctx<'_>, sql_set: &str, id: &Uuid, p: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> R<Aff> {
    let mut q: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = p.to_vec();
    q.push(id);
    let n = q.len();
    // rust-api-ok: the set list is a fixed fragment from this file
    let r = query_one_c(ctx, &format!(r#"update "affiliate" set {sql_set} where "affiliate"."id" = ${n} returning {AFF_COLS}"#), &q).await?;
    Ok(aff(&r))
}

/// `ensureCoupon`: the affiliate's personal code, made once.
async fn ensure_coupon(ctx: &Ctx<'_>, a: Aff, c: &Value) -> R<Aff> {
    if c["enabled"] != json!(true) || a.discount_id.is_some() {
        return Ok(a);
    }
    let mut code = norm_code(&a.code)?;
    for n in 2..50 {
        let clash = query_opt_c(ctx, r#"select "id" from "discount" where "discount"."code" = $1"#, &[&code]).await?;
        if clash.is_none() {
            break;
        }
        code = norm_code(&format!("{}{n}", a.code))?;
    }
    let who = if a.name.is_empty() { &a.code } else { &a.name };
    let title = js_slice(&format!("Affiliate: {who}"), 120).ok_or_else(|| back("title cut inside a surrogate pair"))?;
    let f = coupon_fields(c);
    let made = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "discount" ("id", "store_id", "title", "kind", "code", "type", "method", "value", "applies_to", "applies_to_ids", "product_values", "status") values ({NEW_ID_SQL}, $1, $2, 'code', $3, $4, 'percent', $5, $6, $7, $8, 'active') returning "id""#),
        &[&ctx.scope.member.store_id, &title, &code, &f.ty, &f.value, &f.applies_to, &f.ids, &f.pv],
    )
    .await?;
    let made: Uuid = made.get(0);
    record_code(ctx, &a.id, "coupon", &code, Some(made)).await?;
    update_aff(ctx, r#""discount_id" = $1, "coupon_code" = $2, "updated_at" = $3"#, &a.id, &[&made, &code, &now()]).await
}

/// `switchOff`: the code stops; the discount is kept.
async fn switch_off(ctx: &Ctx<'_>, a: Aff) -> R<Aff> {
    let Some(d) = a.discount_id else { return Ok(a) };
    exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now(), &d]).await?;
    update_aff(ctx, r#""coupon_code" = null, "updated_at" = $1"#, &a.id, &[&now()]).await
}

/// `switchCouponOn`: their earlier code back at the program's discount, or a first one.
async fn switch_on(ctx: &Ctx<'_>, a: Aff, c: &Value) -> R<Aff> {
    let Some(d) = a.discount_id else { return ensure_coupon(ctx, a, c).await };
    match set_coupon_fields(ctx, &d, c, true, false).await? {
        None => ensure_coupon(ctx, Aff { discount_id: None, ..a }, c).await,
        Some(kept) => {
            let code: Option<String> = kept.get(0);
            update_aff(ctx, r#""coupon_code" = $1, "updated_at" = $2"#, &a.id, &[&code, &now()]).await
        }
    }
}

/// `syncCoupon`: one affiliate's code in step with the program's switch.
async fn sync_coupon(ctx: &Ctx<'_>, a: Aff, c: &Value) -> R<Aff> {
    if c["enabled"] != json!(true) {
        return switch_off(ctx, a).await;
    }
    if a.status != "approved" || a.coupon_code.is_some() {
        return Ok(a);
    }
    switch_on(ctx, a, c).await
}

/// `setAffiliateProgram` once the target program is known to be open.
pub(super) async fn move_affiliate(ctx: &Ctx<'_>, affiliate: &Uuid, program: &Uuid) -> R<bool> {
    let Some(p) = get_program(ctx, program).await? else { return Ok(false) };
    if p.archived {
        return Ok(false);
    }
    // rust-api-ok: AFF_COLS is a fixed column list
    let Some(r) = query_opt_c(ctx, &format!(r#"update "affiliate" set "program_id" = $1, "updated_at" = $2 where "affiliate"."id" = $3 returning {AFF_COLS}"#), &[&p.id, &now(), affiliate]).await? else {
        return Err(not_found("Affiliate not found"));
    };
    let a = aff(&r);
    let c = p.rules["coupon"].clone();
    if let Some(d) = a.discount_id {
        set_coupon_fields(ctx, &d, &c, false, true).await?;
    }
    sync_coupon(ctx, a, &c).await?;
    Ok(true)
}

/// `affiliates.setProgram`.
pub async fn aff_set_program(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_set_program"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let program = uid_at(&input, "programId")?;
    if !move_affiliate(ctx, &id, &program).await? {
        return Err(not_found("Program not found"));
    }
    let out = ok_true();
    record_change(ctx, "affiliates.setProgram", &i, &out).await;
    Ok(out)
}

/// `approveAffiliate`: approved, their code at the program's discount, the email queued.
async fn approve(ctx: &Ctx<'_>, id: &Uuid) -> R<V> {
    let Some(before) = load_aff(ctx, id).await? else { return Err(not_found("Affiliate not found")) };
    if before.status == "approved" {
        return public_aff(ctx, id).await;
    }
    let program = program_of(ctx, before.program_id).await?;
    let at = now();
    let a = update_aff(ctx, r#""status" = 'approved', "approved_at" = $1, "updated_at" = $2"#, id, &[&at, &at]).await?;
    let c = program.rules["coupon"].clone();
    if c["enabled"] == json!(true) {
        switch_on(ctx, a, &c).await?;
    } else {
        sync_coupon(ctx, a, &c).await?;
    }
    super::kit_writes_c::outbox(ctx, "affiliate.approved", json!({ "affiliateId": id.to_string() })).await?;
    public_aff(ctx, id).await
}

/// `affiliates.approve`.
pub async fn aff_approve(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let out = approve(ctx, &id).await?;
    record_change(ctx, "affiliates.approve", &i, &out).await;
    Ok(out)
}

/// `retireCoupon`: the old code's discount off and its history row retired.
async fn retire_coupon(ctx: &Ctx<'_>, a: &Aff) -> R<()> {
    let Some(d) = a.discount_id else { return Ok(()) };
    exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now(), &d]).await?;
    exec_c(ctx, r#"update "affiliate_code" set "status" = 'retired', "retired_at" = $1 where ("affiliate_code"."kind" = 'coupon' and "affiliate_code"."discount_id" = $2)"#, &[&now(), &d]).await?;
    Ok(())
}

/// `affiliates.rotateCoupon`: the leaked code stops, a new one is made.
pub async fn aff_rotate_coupon(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let Some(a) = load_aff(ctx, &id).await? else { return Err(not_found("Affiliate not found")) };
    if a.status != "approved" {
        return Err(precondition("Only approved affiliates have a code"));
    }
    let program = program_of(ctx, a.program_id).await?;
    retire_coupon(ctx, &a).await?;
    let cleared = update_aff(ctx, r#""discount_id" = null, "coupon_code" = null, "updated_at" = $1"#, &id, &[&now()]).await?;
    ensure_coupon(ctx, cleared, &program.rules["coupon"]).await?;
    let out = public_aff(ctx, &id).await?;
    record_change(ctx, "affiliates.rotateCoupon", &i, &out).await;
    Ok(out)
}

/// `codeTaken`: an affiliate has (or had) the link code, or a discount uses it.
async fn code_taken(ctx: &Ctx<'_>, code: &str) -> R<bool> {
    let own = query_opt_c(
        ctx,
        r#"select "affiliate"."id" from "affiliate" where ("affiliate"."store_id" = $1 and ("affiliate"."code" = $2 or "affiliate"."id" in (select "affiliate_code"."affiliate_id" from "affiliate_code" where "affiliate_code"."kind" = 'link' and "affiliate_code"."code" = $2))) limit 1"#,
        &[&ctx.scope.member.store_id, &code],
    )
    .await?;
    if own.is_some() {
        return Ok(true);
    }
    let used = query_opt_c(ctx, r#"select "id" from "discount" where "discount"."code" = $1 limit 1"#, &[&norm_code(code)?]).await?;
    Ok(used.is_some())
}

/// `affiliates.decideCode` (`decideCodeRequest`).
pub async fn aff_decide_code(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_decide_code"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let Some(a) = load_aff(ctx, &id).await? else { return Err(not_found("Affiliate not found")) };
    let Some(Value::Object(request)) = a.code_request.clone() else { return Err(precondition("There is no code request waiting")) };
    if request.get("status").and_then(Value::as_str) != Some("pending") {
        return Err(precondition("There is no code request waiting"));
    }
    let mut next = request.clone();
    if s_at(&input, "decision") == Some("decline") {
        next.insert("status".into(), json!("declined"));
        update_aff(ctx, r#""code_request" = $1, "updated_at" = $2"#, &id, &[&Value::Object(next), &now()]).await?;
    } else {
        let Some(code) = request.get("code").and_then(Value::as_str).map(String::from) else { return Err(back("code request without a code")) };
        if code_taken(ctx, &code).await? {
            return Err(precondition("That code was taken in the meantime"));
        }
        let program = program_of(ctx, a.program_id).await?;
        record_code(ctx, &a.id, "link", &a.code, None).await?;
        exec_c(
            ctx,
            r#"update "affiliate_code" set "status" = 'retired', "retired_at" = $1 where ("affiliate_code"."affiliate_id" = $2 and "affiliate_code"."kind" = 'link' and "affiliate_code"."code" = $3)"#,
            &[&now(), &a.id, &a.code],
        )
        .await?;
        record_code(ctx, &a.id, "link", &code, None).await?;
        retire_coupon(ctx, &a).await?;
        next.insert("status".into(), json!("approved"));
        let renamed = update_aff(ctx, r#""code" = $1, "code_request" = $2, "discount_id" = null, "coupon_code" = null, "updated_at" = $3"#, &id, &[&code, &Value::Object(next), &now()]).await?;
        ensure_coupon(ctx, renamed, &program.rules["coupon"]).await?;
    }
    let out = public_aff(ctx, &id).await?;
    record_change(ctx, "affiliates.decideCode", &i, &out).await;
    Ok(out)
}

/// `freeCode`: a free referral code from a name (`asha-k`, else `asha-k2`...).
async fn free_code(ctx: &Ctx<'_>, wanted: &str) -> R<String> {
    let s = slugify(wanted).ok_or_else(|| back("non-ASCII name (slugify)"))?;
    let cut: String = s.chars().take(24).collect();
    let mut base = match cut.trim_end_matches('-') {
        "" => "partner".to_string(),
        b => b.to_string(),
    };
    while base.len() < 3 {
        base.push('0');
    }
    for n in 1..500 {
        let code = if n == 1 { base.clone() } else { format!("{base}{n}") };
        let taken = query_opt_c(
            ctx,
            r#"select "affiliate"."id" from "affiliate" where ("affiliate"."store_id" = $1 and ("affiliate"."code" = $2 or "affiliate"."id" in (select "affiliate_code"."affiliate_id" from "affiliate_code" where "affiliate_code"."kind" = 'link' and "affiliate_code"."code" = $2)))"#,
            &[&ctx.scope.member.store_id, &code],
        )
        .await?;
        if taken.is_none() {
            return Ok(code);
        }
    }
    Err(back("no free referral code (TS adds random letters)"))
}

/// `affiliates.add`: the merchant adds someone by hand (`applyAsAffiliate`, source `added`).
pub async fn aff_add(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_add"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let chosen = match input.get("programId") {
        Some(_) => get_program(ctx, &uid_at(&input, "programId")?).await?,
        None => Some(default_program(ctx).await?),
    };
    let Some(chosen) = chosen else { return Err(not_found("Program not found")) };
    if chosen.archived {
        return Err(not_found("Program not found"));
    }
    // blockedKinds({ email, email_domain }): the HMAC indexes under the settings secret.
    let raw_email = str_of(&input, "email");
    let mut wanted_idx: Vec<(String, String)> = Vec::new();
    let any_rows = query_opt_c(ctx, r#"select 1 from "affiliate_blocklist" limit 1"#, &[]).await?.is_some();
    if any_rows {
        let Some(secret) = ctx.keys.current.as_deref() else { return Err(back("no SETTINGS_SECRET")) };
        let domain = raw_email.split_once('@').map(|(_, d)| d);
        for (kind, raw) in [("email", Some(raw_email)), ("email_domain", domain)] {
            if let Some(key) = raw.filter(|r| !r.is_empty()).map(|r| super::kit_writes_apps6::blocklist_key(kind, r)).transpose()?.flatten() {
                wanted_idx.push((kind.to_string(), super::kit_writes_apps6::fraud_index(kind, &key, secret)));
            }
        }
    }
    for (kind, idx) in &wanted_idx {
        if query_opt_c(ctx, r#"select 1 from "affiliate_blocklist" where ("affiliate_blocklist"."kind" = $1 and "affiliate_blocklist"."value_index" = $2)"#, &[kind, idx]).await?.is_some() {
            return Err(precondition("This application cannot be accepted"));
        }
    }
    let name = js_trim(str_of(&input, "name")).to_string();
    let email = str_of(&input, "email");
    let local = email.split('@').next().unwrap_or("");
    let wanted = if !name.is_empty() { name.as_str() } else if !local.is_empty() { local } else { "partner" };
    let code = free_code(ctx, wanted).await?;
    let name = js_slice(&name, 120).ok_or_else(|| back("name"))?;
    let email = js_trim(email);
    if !email.is_ascii() {
        return Err(back("non-ASCII email (JS toLowerCase)"));
    }
    let email = Some(email.to_ascii_lowercase()).filter(|e| !e.is_empty());
    let social = js_slice(js_trim(str_of(&input, "social")), 200).ok_or_else(|| back("social"))?;
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "affiliate" ("id", "store_id", "customer_id", "program_id", "code", "name", "email", "phone_index", "social", "message", "source", "signup_ip_index", "review_reasons", "answers") values ({NEW_ID_SQL}, $1, null, $2, $3, $4, $5, null, $6, '', 'added', null, '[]'::jsonb, '{{}}'::jsonb) returning "id""#),
        &[&ctx.scope.member.store_id, &chosen.id, &code, &name, &email, &social],
    )
    .await?;
    let id: Uuid = row.get(0);
    record_code(ctx, &id, "link", &code, None).await?;
    let out = if input.get("approve") == Some(&json!(false)) { public_aff(ctx, &id).await? } else { approve(ctx, &id).await? };
    record_change(ctx, "affiliates.add", &i, &out).await;
    Ok(out)
}

// ---- Loyalty: tiers.recalc ---------------------------------------------------------------------

const YEAR_MS: i64 = 365 * 86_400_000;

/// `loyalty.tiers.recalc` (`recalcTier`) for a member who stays, moves down or leaves every tier.
pub async fn loyalty_tiers_recalc(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_tiers_recalc"), &i)?;
    let settings = super::kit_batch3::app_settings(ctx, "loyalty", "Install the Loyalty points app first", zprog!("loyalty_settings")).await?;
    let customer = uid_at(&input, "customerId")?;
    // rust-api-ok: the store's tiers (settings-sized), as listTiers reads them
    let tiers: Vec<(Uuid, i32, Option<String>)> = query_c(ctx, r#"select "id", "threshold", "customer_tag" from "loyalty_tier" order by "loyalty_tier"."threshold" asc, "loyalty_tier"."position" asc, "loyalty_tier"."created_at" asc"#, &[])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect();
    let Some(member) = query_opt_c(ctx, r#"select "id", "tier_id" from "loyalty_member" where "loyalty_member"."customer_id" = $1 for update"#, &[&customer]).await? else {
        return Err(back("no member row yet (TS makes one with a random referral code)"));
    };
    if str_of(&settings, "tierBasis") == "spend" {
        return Err(back("spend tiers read the money-spent query (TS)"));
    }
    let at = now();
    let since = (str_of(&settings, "tierWindow") == "rolling_12m").then(|| at - chrono::Duration::milliseconds(YEAR_MS));
    let sum = query_one_c(
        ctx,
        r#"select coalesce(sum("points"), 0)::int from "loyalty_entry" where ("loyalty_entry"."customer_id" = $1 and "loyalty_entry"."status" = 'credited' and "loyalty_entry"."source" not in ('redemption', 'redemption_refund', 'expiry', 'reset') and ($2::timestamptz is null or "loyalty_entry"."created_at" >= $2))"#,
        &[&customer, &since],
    )
    .await?;
    let value = std::cmp::max(0, sum.get::<_, i32>(0));
    let next = tiers.iter().filter(|t| value >= t.1).last();
    let from: Option<Uuid> = member.get(1);
    let to = next.map(|t| t.0);
    let id_v = |u: Option<Uuid>| u.map_or(Value::Null, |u| json!(u.to_string()));
    if from == to {
        let out = V::J(json!({ "changed": false, "fromTierId": id_v(from), "toTierId": id_v(to) }));
        record_change(ctx, "loyalty.tiers.recalc", &i, &out).await;
        return Ok(out);
    }
    let old = tiers.iter().find(|t| Some(t.0) == from);
    let up = next.filter(|n| old.map_or(true, |o| n.1 > o.1)).map(|n| n.0);
    let member_id: Uuid = member.get(0);
    exec_c(ctx, r#"update "loyalty_member" set "tier_id" = $1, "tier_changed_at" = $2 where "loyalty_member"."id" = $3"#, &[&to, &at, &member_id]).await?;
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "loyalty_tier_change" ("id", "store_id", "customer_id", "from_tier_id", "to_tier_id", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5)"#),
        &[&ctx.scope.member.store_id, &customer, &from, &to, &at],
    )
    .await?;
    // retag
    let tier_tags: HashSet<&str> = tiers.iter().filter_map(|t| t.2.as_deref()).filter(|t| !t.is_empty()).collect();
    if !tier_tags.is_empty() {
        if let Some(c) = query_opt_c(ctx, r#"select "tags" from "customer" where "customer"."id" = $1"#, &[&customer]).await? {
            let tags: Vec<String> = c.get(0);
            let mut kept: Vec<String> = tags.iter().filter(|t| !tier_tags.contains(t.as_str())).cloned().collect();
            if let Some(tag) = next.and_then(|n| n.2.clone()).filter(|t| !t.is_empty()) {
                kept.push(tag);
            }
            if kept != tags {
                exec_c(ctx, r#"update "customer" set "tags" = $1, "updated_at" = $2 where "customer"."id" = $3"#, &[&kept, &at, &customer]).await?;
            }
        }
    }
    if let Some(tier) = up {
        unlock(ctx, &customer, &tier, at).await?;
    }
    let out = V::J(json!({ "changed": true, "fromTierId": id_v(from), "toTierId": id_v(to) }));
    record_change(ctx, "loyalty.tiers.recalc", &i, &out).await;
    Ok(out)
}

/// `unlock`: the "tier unlocked" email row (once per tier) and, the first time, the tier's free
/// reward. The reward code is random, so a fresh email with a reward to grant hands back.
async fn unlock(ctx: &Ctx<'_>, customer: &Uuid, tier: &Uuid, at: chrono::DateTime<chrono::Utc>) -> R<()> {
    let t = query_one_c(ctx, r#"select "name", "perks", "reward_id" from "loyalty_tier" where "loyalty_tier"."id" = $1"#, &[tier]).await?;
    let (name, perks, reward): (String, Value, Option<Uuid>) = (t.get(0), t.get(1), t.get(2));
    let reward_title: Option<String> = match reward {
        Some(r) => query_opt_c(ctx, r#"select "title" from "loyalty_reward" where "loyalty_reward"."id" = $1"#, &[&r]).await?.map(|row| row.get(0)),
        None => None,
    };
    let data = json!({ "tierName": name, "perks": perks, "rewardTitle": reward_title });
    let key = format!("tier:{tier}");
    let fresh = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "loyalty_notification" ("id", "store_id", "customer_id", "template", "dedupe_key", "data", "created_at") values ({NEW_ID_SQL}, $1, $2, 'loyalty_tier_unlocked', $3, $4, $5) on conflict do nothing returning "id""#),
        &[&ctx.scope.member.store_id, customer, &key, &data, &at],
    )
    .await?
    .is_some();
    if fresh && reward_title.is_some() {
        return Err(back("the tier's free reward makes a random code (TS)"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uuid_pattern() {
        assert!(zod_uuid("0190f3c2-7d1a-7b2c-8d3e-1234567890ab"));
        assert!(!zod_uuid("0190f3c2-7d1a-9b2c-8d3e-1234567890ab"));
        assert!(!zod_uuid("0190f3c2-7d1a-7b2c-cd3e-1234567890ab"));
    }

    #[test]
    fn slug_pattern() {
        assert!(program_slug_ok("a"));
        assert!(program_slug_ok("creators-2"));
        assert!(!program_slug_ok("-a"));
        assert!(!program_slug_ok("a-"));
        assert!(!program_slug_ok("A"));
    }

    #[test]
    fn break_inputs_sorted_and_bounded() {
        let o = json!({ "productIds": ["0190f3c2-7d1a-7b2c-8d3e-1234567890ab"], "title": "Deal", "tiers": [
            { "quantity": 3, "percent": 1500, "label": "Buy 3" }, { "quantity": 1, "percent": 0, "label": "Buy 1" }, { "quantity": 2, "percent": 1000, "label": "" } ] });
        let got = break_inputs(&o);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].0, 2);
        assert_eq!(got[0].1["goalBelow"], json!(3));
        assert_eq!(got[0].1["title"], json!("Deal"));
        assert_eq!(got[1].1["goalBelow"], Value::Null);
        assert!(owned_ok(&got[0].1));
    }

    #[test]
    fn coupon_fields_products() {
        let c = json!({ "enabled": true, "bp": 1000, "appliesTo": "products", "targets": [
            { "target": "product", "id": "a", "bp": 1500 }, { "target": "collection", "id": "c", "bp": 3000 }, { "target": "product", "id": "b", "bp": 500 } ] });
        let f = coupon_fields(&c);
        assert_eq!(f.value, 1500);
        assert_eq!(f.ids, json!(["a", "b"]));
        assert_eq!(f.pv, Some(json!({ "a": 1500, "b": 500 })));
    }
}
