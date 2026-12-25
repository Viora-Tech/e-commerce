//! Writes, apps group 3: the Cart drawer's whole-config writes. Saving the editor's draft,
//! copying a cart, making a cart live (Activate) and starting an A/B test from the carts list.
//!
//! They all parse a stored or sent drawer config like core's `CartDrawerConfigSchema` does:
//! the `cart_drawer_config` program is the schema without its two `superRefine`s (checked here
//! after the parse), then `normaliseSections`. Hand-backs: Custom HTML on a saved draft (TS runs
//! `sanitize-html` on it), and an Activate that would write any discount (a reward tier, an
//! upsell discount, a bundle or a quantity break): Rust only publishes drafts that write none.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_apps1::{cart_required, precondition};
use super::kit_writes_d::uid_at;
use super::mo_values::js_trim;
use super::writes::{record_change, NEW_ID_SQL};
use super::zparse::safe_parse;
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use tokio_postgres::Row;
use uuid::Uuid;

// ---- the config -------------------------------------------------------------------------------

/// `CART_SECTION_KEYS` with each one's group rank (`CART_SECTION_GROUPS` order of
/// `SECTION_GROUP[key]`: general 0, body 1, footer 2).
const SECTIONS: [(&str, usize); 15] = [
    ("settings", 0),
    ("announcement", 1),
    ("timer", 1),
    ("rewards", 1),
    ("recommendations", 1),
    ("lineItems", 1),
    ("upsells", 1),
    ("notes", 1),
    ("addons", 2),
    ("discountCode", 2),
    ("savings", 2),
    ("subtotal", 2),
    ("trust", 2),
    ("paymentIcons", 2),
    ("checkout", 2),
];
const ALWAYS_ON: [&str; 3] = ["settings", "lineItems", "checkout"];
const DEFAULT_ON: [&str; 7] = ["settings", "rewards", "recommendations", "lineItems", "upsells", "discountCode", "checkout"];
const MAX_QUANTITY_GOAL: f64 = 10_000.0;
const MAX_CARTS: i64 = 20;
const MAX_NAME: usize = 60;
const DRAWER_MANAGER: &str = "cart-upsell";

/// `normaliseSections`: every key once in its saved order (first place wins, missing keys at
/// their default place), grouped as the tree shows them; always-on sections on.
fn normalise_sections(saved: &[Value]) -> Value {
    let mut seen: Vec<(String, bool)> = Vec::new();
    for s in saved {
        let key = s.get("key").and_then(Value::as_str).unwrap_or_default();
        if !seen.iter().any(|(k, _)| k == key) {
            seen.push((key.to_string(), s.get("enabled").and_then(Value::as_bool).unwrap_or(false)));
        }
    }
    let mut order: Vec<String> = seen.iter().map(|(k, _)| k.clone()).collect();
    for (k, _) in SECTIONS {
        if !seen.iter().any(|(s, _)| s == k) {
            order.push(k.to_string());
        }
    }
    let rank = |k: &str| SECTIONS.iter().find(|(s, _)| *s == k).map(|(_, r)| *r).unwrap_or(usize::MAX);
    let mut idx: Vec<(usize, String)> = order.into_iter().enumerate().collect();
    idx.sort_by(|a, b| rank(&a.1).cmp(&rank(&b.1)).then(a.0.cmp(&b.0)));
    Value::Array(
        idx.into_iter()
            .map(|(_, key)| {
                let on = ALWAYS_ON.contains(&key.as_str()) || seen.iter().find(|(k, _)| *k == key).map(|(_, e)| *e).unwrap_or(DEFAULT_ON.contains(&key.as_str()));
                json!({ "key": key, "enabled": on })
            })
            .collect(),
    )
}

fn arr<'a>(v: &'a Value, path: &[&str]) -> &'a [Value] {
    let mut cur = v;
    for p in path {
        cur = match cur.get(p) {
            Some(x) => x,
            None => return &[],
        };
    }
    cur.as_array().map(Vec::as_slice).unwrap_or(&[])
}

/// The schema's two refines: quantity goals at most 10,000; each break offer's quantities once
/// and one "Most popular" at most.
fn refines_pass(c: &Value) -> bool {
    if c.pointer("/rewards/goal").and_then(Value::as_str) == Some("quantity")
        && arr(c, &["rewards", "tiers"]).iter().any(|t| t.get("goal").and_then(Value::as_f64).is_some_and(|g| g > MAX_QUANTITY_GOAL))
    {
        return false;
    }
    for o in arr(c, &["productOffers", "breaks"]) {
        let tiers = arr(o, &["tiers"]);
        let qs: Vec<String> = tiers.iter().map(|t| t.get("quantity").map(Value::to_string).unwrap_or_default()).collect();
        if qs.iter().collect::<HashSet<_>>().len() != qs.len() {
            return false;
        }
        if tiers.iter().filter(|t| t.get("popular").and_then(Value::as_bool) == Some(true)).count() > 1 {
            return false;
        }
    }
    true
}

/// `CartDrawerConfigSchema.safeParse(raw)` (refines included), sections not normalised.
fn schema_parse(raw: &Value) -> R<Option<Value>> {
    let Some(c) = safe_parse(zprog!("cart_drawer_config"), raw).map_err(back)? else { return Ok(None) };
    Ok(refines_pass(&c).then_some(c))
}

/// `parseCartDrawerConfig(raw)`: the full config, or None when it does not parse.
fn parse_config(raw: &Value) -> R<Option<Value>> {
    let raw = if raw.is_null() { json!({}) } else { raw.clone() };
    let Some(mut c) = schema_parse(&raw)? else { return Ok(None) };
    let sections = normalise_sections(arr(&c, &["sections"]));
    c["sections"] = sections;
    Ok(Some(c))
}

/// `configOf`: the parsed config, else the default one.
fn config_of(raw: &Value) -> R<Value> {
    match parse_config(raw)? {
        Some(c) => Ok(c),
        None => konst!("cart_drawer_defaults").get("none").cloned().ok_or_else(|| back("defaults")),
    }
}

fn set_in(c: &mut Value, part: &str, key: &str, v: Value) {
    if let Some(o) = c.get_mut(part).and_then(Value::as_object_mut) {
        o.insert(key.to_string(), v);
    }
}

fn falsy_str(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => s.is_empty(),
        Some(Value::Bool(b)) => !b,
        _ => false,
    }
}

/// `checkComplete`: a gift, add-on or bundle without its product is refused.
fn check_complete(d: &Value) -> R<()> {
    let refuse = |label: &Value| Err(precondition(&format!("Pick the product for \"{}\" before publishing", label.as_str().unwrap_or_default())));
    for t in arr(d, &["rewards", "tiers"]) {
        let r = t.get("reward").cloned().unwrap_or(Value::Null);
        if r.get("kind").and_then(Value::as_str) == Some("gift") && (falsy_str(r.get("productId")) || falsy_str(r.get("variantId"))) {
            return refuse(t.get("label").unwrap_or(&Value::Null));
        }
    }
    for a in arr(d, &["addons"]) {
        if falsy_str(a.get("productId")) || falsy_str(a.get("variantId")) {
            return refuse(a.get("title").unwrap_or(&Value::Null));
        }
    }
    for b in arr(d, &["productOffers", "bundles"]) {
        if falsy_str(b.get("productId")) {
            return refuse(b.get("title").unwrap_or(&Value::Null));
        }
    }
    Ok(())
}

/// `versionBLive(b, a)`: B's look over A's money offers.
fn version_b_live(b: &Value, a: &Value) -> Value {
    let mut out = b.clone();
    let mut rewards = a.get("rewards").cloned().unwrap_or(json!({}));
    if let Some(o) = rewards.as_object_mut() {
        o.insert("showOnEmpty".into(), b.pointer("/rewards/showOnEmpty").cloned().unwrap_or(Value::Null));
        o.insert("doneText".into(), b.pointer("/rewards/doneText").cloned().unwrap_or(Value::Null));
    }
    out["rewards"] = rewards;
    let mut upsells = b.get("upsells").cloned().unwrap_or(json!({}));
    let a_discount = a.pointer("/upsells/discount").cloned().unwrap_or(Value::Null);
    if let Some(o) = upsells.as_object_mut() {
        o.insert("discount".into(), a_discount.clone());
        o.insert("discountId".into(), a.pointer("/upsells/discountId").cloned().unwrap_or(Value::Null));
        if !a_discount.is_null() {
            o.insert("mode".into(), a.pointer("/upsells/mode").cloned().unwrap_or(Value::Null));
            o.insert("productIds".into(), a.pointer("/upsells/productIds").cloned().unwrap_or(Value::Null));
        }
    }
    out["upsells"] = upsells;
    out["productOffers"] = a.get("productOffers").cloned().unwrap_or(Value::Null);
    out["postPurchase"] = a.get("postPurchase").cloned().unwrap_or(Value::Null);
    out
}

// ---- rows -------------------------------------------------------------------------------------

struct Drawer {
    id: Uuid,
    name: String,
    draft: Value,
    live: Option<Value>,
    role: Option<String>,
    created_at: chrono::DateTime<chrono::Utc>,
}

const DRAWER_COLS: &str = r#""id", "name", "draft", "live", "role", "created_at""#;

fn drawer(r: &Row) -> Drawer {
    Drawer { id: r.get(0), name: r.get(1), draft: r.get(2), live: r.get(3), role: r.get(4), created_at: r.get(5) }
}

/// `drawerRows`: the main cart and Version B.
async fn rows(ctx: &Ctx<'_>) -> R<(Option<Drawer>, Option<Drawer>)> {
    // rust-api-ok: DRAWER_COLS is a fixed column list; at most two rows (unique store+role)
    let rs = query_c(ctx, &format!(r#"select {DRAWER_COLS} from "cart_drawer" where "cart_drawer"."role" is not null"#), &[]).await?;
    let mut a = None;
    let mut b = None;
    for r in &rs {
        let d = drawer(r);
        match d.role.as_deref() {
            Some("a") if a.is_none() => a = Some(d),
            Some("b") if b.is_none() => b = Some(d),
            _ => {}
        }
    }
    Ok((a, b))
}

async fn by_id(ctx: &Ctx<'_>, id: &Uuid) -> R<Option<Drawer>> {
    // rust-api-ok: DRAWER_COLS is a fixed column list
    Ok(query_opt_c(ctx, &format!(r#"select {DRAWER_COLS} from "cart_drawer" where "cart_drawer"."id" = $1"#), &[id]).await?.map(|r| drawer(&r)))
}

async fn cart_count(ctx: &Ctx<'_>) -> R<i64> {
    // rust-api-ok: count(*) is one row (the store's carts, RLS-scoped)
    Ok(query_one_c(ctx, r#"select count(*) from "cart_drawer""#, &[]).await?.get::<_, i64>(0))
}

/// `name.slice(0, 60)` in UTF-16 units; None when the cut would split a surrogate pair.
fn js_slice60(s: &str) -> Option<String> {
    let mut units = 0usize;
    let mut out = String::new();
    for ch in s.chars() {
        let n = ch.len_utf16();
        if units + n > MAX_NAME {
            if units < MAX_NAME {
                return None;
            }
            break;
        }
        units += n;
        out.push(ch);
    }
    Some(out)
}

// ---- saveDraft --------------------------------------------------------------------------------

/// `keepServerIds(next, prev)`: the discount ids are the stored config's, by tier, upsell,
/// bundle and break tier; sections normalised.
fn keep_server_ids(mut next: Value, prev: Option<&Value>) -> Value {
    let map_of = |path: &[&str], key: &dyn Fn(&Value) -> Option<String>| -> HashMap<String, Value> {
        let mut m = HashMap::new();
        if let Some(p) = prev {
            for x in arr(p, path) {
                if let Some(k) = key(x) {
                    m.insert(k, x.get("discountId").cloned().unwrap_or(Value::Null));
                }
            }
        }
        m
    };
    let id_of = |x: &Value| x.get("id").map(Value::to_string);
    let tier_ids = map_of(&["rewards", "tiers"], &id_of);
    let bundle_ids = map_of(&["productOffers", "bundles"], &id_of);
    let mut break_ids: HashMap<String, Value> = HashMap::new();
    if let Some(p) = prev {
        for o in arr(p, &["productOffers", "breaks"]) {
            for t in arr(o, &["tiers"]) {
                break_ids.insert(format!("{}:{}", id_of(o).unwrap_or_default(), t.get("quantity").map(Value::to_string).unwrap_or_default()), t.get("discountId").cloned().unwrap_or(Value::Null));
            }
        }
    }
    let lookup = |m: &HashMap<String, Value>, k: Option<String>| k.and_then(|k| m.get(&k).cloned()).filter(|v| !v.is_null()).unwrap_or(Value::Null);
    let sections = normalise_sections(arr(&next, &["sections"]));
    next["sections"] = sections;
    if let Some(tiers) = next.pointer_mut("/rewards/tiers").and_then(Value::as_array_mut) {
        for t in tiers.iter_mut() {
            let v = lookup(&tier_ids, id_of(t));
            t["discountId"] = v;
        }
    }
    let upsell = prev.and_then(|p| p.pointer("/upsells/discountId")).cloned().filter(|v| !v.is_null()).unwrap_or(Value::Null);
    set_in(&mut next, "upsells", "discountId", upsell);
    if let Some(bundles) = next.pointer_mut("/productOffers/bundles").and_then(Value::as_array_mut) {
        for b in bundles.iter_mut() {
            let v = lookup(&bundle_ids, id_of(b));
            b["discountId"] = v;
        }
    }
    if let Some(breaks) = next.pointer_mut("/productOffers/breaks").and_then(Value::as_array_mut) {
        for o in breaks.iter_mut() {
            let oid = id_of(o).unwrap_or_default();
            if let Some(tiers) = o.get_mut("tiers").and_then(Value::as_array_mut) {
                for t in tiers.iter_mut() {
                    let k = format!("{}:{}", oid, t.get("quantity").map(Value::to_string).unwrap_or_default());
                    let v = break_ids.get(&k).cloned().filter(|v| !v.is_null()).unwrap_or(Value::Null);
                    t["discountId"] = v;
                }
            }
        }
    }
    next
}

/// `cartUpsell.saveDraft` (`saveCartDrawerDraft`).
pub async fn cu_save_draft(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_save_draft"), &i)?;
    cart_required(ctx).await?;
    let Some(config) = input.get("config") else { return Err(back("config: CartDrawerConfigSchema.parse(undefined) throws (TS 500)")) };
    let Some(parsed) = schema_parse(config)? else { return Err(back("config refused by CartDrawerConfigSchema (TS throws)")) };
    let version = s_at(&input, "version").unwrap_or("a").to_string();
    let cart_id = match input.get("cartId") {
        Some(_) => Some(uid_at(&input, "cartId")?),
        None => None,
    };
    let (a, b) = rows(ctx).await?;
    let row = match &cart_id {
        Some(id) => by_id(ctx, id).await?,
        None => {
            if version == "b" {
                b
            } else {
                a
            }
        }
    };
    if cart_id.is_some() && row.is_none() {
        return Err(precondition("This cart was deleted"));
    }
    if version == "b" && row.is_none() {
        return Err(precondition("Start an A/B test first"));
    }
    let prev = match &row {
        Some(r) => parse_config(&r.draft)?,
        None => None,
    };
    let draft = keep_server_ids(parsed, prev.as_ref());
    let html = draft.pointer("/custom/html").and_then(Value::as_str).unwrap_or_default();
    if !js_trim(html).is_empty() {
        return Err(back("Custom HTML is cleaned by sanitize-html (TS)"));
    }
    match &row {
        Some(r) => exec_c(ctx, r#"update "cart_drawer" set "draft" = $1, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&draft, &now(), &r.id]).await?,
        None => exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "cart_drawer" ("id", "store_id", "draft", "role") values ({NEW_ID_SQL}, $1, $2, 'a')"#),
            &[&ctx.scope.member.store_id, &draft],
        )
        .await?,
    };
    let out = V::J(draft);
    record_change(ctx, "cartUpsell.saveDraft", &i, &out).await;
    Ok(out)
}

// ---- duplicateCart ----------------------------------------------------------------------------

/// `cartUpsell.duplicateCart`: a draft copy named "<name> copy", without discount ids.
pub async fn cu_duplicate_cart(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    cart_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let Some(from) = by_id(ctx, &id).await? else { return Err(precondition("This cart was deleted")) };
    if cart_count(ctx).await? >= MAX_CARTS {
        return Err(precondition("Delete a cart to make room"));
    }
    let name = js_slice60(&format!("{} copy", from.name)).ok_or_else(|| back("name cut splits a surrogate pair"))?;
    let mut draft = config_of(&from.draft)?;
    if let Some(tiers) = draft.pointer_mut("/rewards/tiers").and_then(Value::as_array_mut) {
        for t in tiers.iter_mut() {
            t["discountId"] = Value::Null;
        }
    }
    set_in(&mut draft, "upsells", "discountId", Value::Null);
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "cart_drawer" ("id", "store_id", "name", "draft") values ({NEW_ID_SQL}, $1, $2, $3) returning "id""#),
        &[&ctx.scope.member.store_id, &name, &draft],
    )
    .await?;
    let out = V::obj().set("id", row.get::<_, Uuid>(0).to_string()).build();
    record_change(ctx, "cartUpsell.duplicateCart", &i, &out).await;
    Ok(out)
}

// ---- createTest -------------------------------------------------------------------------------

/// `cartUpsell.createTest` (`startDrawerCartTest`): Version B from a draft cart or a copy of
/// the main cart, at `percent`, live at once over the main cart's money offers.
pub async fn cu_create_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_create_test"), &i)?;
    cart_required(ctx).await?;
    let percent = input.get("percent").and_then(Value::as_f64).ok_or_else(|| back("percent"))?;
    let cart_id = match input.get("cartId") {
        Some(_) => Some(uid_at(&input, "cartId")?),
        None => None,
    };
    let (a, b) = rows(ctx).await?;
    let Some(a) = a.filter(|a| a.live.is_some()) else { return Err(precondition("Put a cart live before you test another one")) };
    // The checks publish('b') makes, done before anything is written.
    let Some(a_live) = parse_config(a.live.as_ref().unwrap_or(&Value::Null))? else { return Err(precondition("Publish Version A first")) };
    // createVersionB
    let at = now();
    let b_id: Uuid;
    let b_draft: Value;
    if let Some(b) = b {
        b_id = b.id;
        b_draft = b.draft;
    } else if let Some(cid) = cart_id {
        let from = by_id(ctx, &cid).await?;
        let Some(from) = from.filter(|f| f.role.is_none()) else { return Err(precondition("Pick a draft cart to test")) };
        let d = config_of(&from.draft)?;
        check_complete(&d)?;
        exec_c(ctx, r#"update "cart_drawer" set "role" = 'b', "traffic_percent" = 50, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&at, &from.id]).await?;
        b_id = from.id;
        b_draft = from.draft;
    } else {
        let draft = config_of(&a.draft)?;
        check_complete(&draft)?;
        let created = std::cmp::max(at, a.created_at + chrono::Duration::milliseconds(1));
        let row = query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "cart_drawer" ("id", "store_id", "name", "draft", "role", "traffic_percent", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, 'b', 50, $4) returning "id""#),
            &[&ctx.scope.member.store_id, &format!("{} (B)", a.name), &draft, &created],
        )
        .await?;
        b_id = row.get(0);
        b_draft = draft;
    }
    let draft = config_of(&b_draft)?;
    check_complete(&draft)?;
    // setVersionBTraffic
    let p = percent.round().clamp(1.0, 99.0) as i32;
    exec_c(ctx, r#"update "cart_drawer" set "traffic_percent" = $1, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&p, &now(), &b_id]).await?;
    // publishCartDrawer(ctx, 'b')
    let live = version_b_live(&draft, &a_live);
    let at = now();
    exec_c(ctx, r#"update "cart_drawer" set "live" = $1, "published_at" = $2, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&live, &at, &b_id]).await?;
    let out = V::obj().set("id", b_id.to_string()).build();
    record_change(ctx, "cartUpsell.createTest", &i, &out).await;
    Ok(out)
}

// ---- activateCart -----------------------------------------------------------------------------

/// Whether publishing this draft writes any discount (TS writes them; Rust hands back).
fn writes_discounts(d: &Value) -> bool {
    let on = |k: &str| arr(d, &["sections"]).iter().any(|s| s.get("key").and_then(Value::as_str) == Some(k) && s.get("enabled").and_then(Value::as_bool) == Some(true));
    let u = d.get("upsells").cloned().unwrap_or(Value::Null);
    let upsell = !u.get("discount").map_or(true, Value::is_null) && u.get("mode").and_then(Value::as_str) == Some("manual") && !arr(&u, &["productIds"]).is_empty();
    !arr(d, &["rewards", "tiers"]).is_empty() || (upsell && on("upsells")) || !arr(d, &["productOffers", "bundles"]).is_empty() || !arr(d, &["productOffers", "breaks"]).is_empty()
}

/// `cartUpsell.activateCart`: the cart becomes the main cart (taking the old one's offers) and
/// its draft goes live; only when that writes no discount.
pub async fn cu_activate_cart(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    cart_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let Some(row) = by_id(ctx, &id).await? else { return Err(precondition("This cart was deleted")) };
    if row.role.as_deref() == Some("b") {
        return Err(precondition("End the A/B test to make this cart live"));
    }
    let (a, b) = rows(ctx).await?;
    let mut draft = config_of(&row.draft)?;
    let moving = row.role.as_deref() != Some("a");
    if moving {
        if b.is_some() {
            return Err(precondition("End the A/B test before you switch the live cart"));
        }
        if let Some(old) = a.as_ref().filter(|a| a.id != row.id) {
            let old = config_of(&old.draft)?;
            draft["productOffers"] = old.get("productOffers").cloned().unwrap_or(Value::Null);
            draft["postPurchase"] = old.get("postPurchase").cloned().unwrap_or(Value::Null);
        }
    }
    // What publish('a') reads back: the moved draft parsed again.
    let publish = if moving { config_of(&draft)? } else { draft.clone() };
    check_complete(&publish)?;
    if writes_discounts(&publish) {
        return Err(back("publishing writes the drawer's discounts (TS)"));
    }
    let b_draft = match b.as_ref().filter(|b| b.live.is_some()) {
        Some(b) => Some(config_of(&b.draft)?),
        None => None,
    };
    let at = now();
    if moving {
        if let Some(old) = a.as_ref().filter(|a| a.id != row.id) {
            exec_c(ctx, r#"update "cart_drawer" set "role" = null, "live" = null, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&at, &old.id]).await?;
        }
        exec_c(ctx, r#"update "cart_drawer" set "role" = 'a', "traffic_percent" = null, "draft" = $1, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&draft, &at, &row.id]).await?;
    }
    // disableOwnedExcept(ctx, {}): nothing written, so every live drawer discount stops.
    let on: Vec<Uuid> = query_c(ctx, r#"select "id" from "discount" where ("discount"."managed_by" = $1 and "discount"."status" = 'active')"#, &[&DRAWER_MANAGER]).await?.iter().map(|r| r.get(0)).collect();
    for d in on {
        exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now(), &d]).await?;
    }
    let at = now();
    exec_c(ctx, r#"update "cart_drawer" set "draft" = $1, "live" = $1, "published_at" = $2, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&publish, &at, &row.id]).await?;
    if let (Some(b), Some(bd)) = (b.as_ref(), b_draft) {
        exec_c(ctx, r#"update "cart_drawer" set "live" = $1, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&version_b_live(&bd, &publish), &at, &b.id]).await?;
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "cartUpsell.activateCart", &i, &out).await;
    Ok(out)
}

// ---- Affiliates -------------------------------------------------------------------------------

/// `affiliates.programs.archive` (`archiveProgram`) of a program nobody is in; moving its
/// affiliates re-syncs their coupons (TS).
pub async fn aff_program_archive(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_program_archive"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let move_to = uid_at(&input, "moveTo")?;
    let refuse = |m: &str| Err(precondition(m));
    let Some(p) = query_opt_c(ctx, r#"select "is_default" from "affiliate_program" where "affiliate_program"."id" = $1"#, &[&id]).await? else {
        return Err(super::kit_writes_f::not_found("Program not found"));
    };
    if p.get::<_, bool>(0) {
        return refuse("The default program stays open");
    }
    if move_to == id {
        return refuse("Pick another program");
    }
    let target = query_opt_c(ctx, r#"select "archived_at" is not null from "affiliate_program" where "affiliate_program"."id" = $1"#, &[&move_to]).await?;
    if target.map_or(true, |t| t.get::<_, bool>(0)) {
        return Err(super::kit_writes_f::not_found("Program not found"));
    }
    let members = query_one_c(ctx, r#"select count(*) from "affiliate" where "affiliate"."program_id" = $1"#, &[&id]).await?.get::<_, i64>(0);
    if members > 0 {
        return Err(back("moving affiliates re-syncs their coupons (TS)"));
    }
    let at = now();
    exec_c(ctx, r#"update "affiliate_program" set "archived_at" = $1, "updated_at" = $1 where "affiliate_program"."id" = $2"#, &[&at, &id]).await?;
    let out = V::obj().set("moved", 0i64).build();
    record_change(ctx, "affiliates.programs.archive", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_config_matches_core() {
        let got = parse_config(&json!({})).ok().flatten().expect("parses");
        assert_eq!(&got, konst!("cart_drawer_defaults").get("none").unwrap());
    }

    #[test]
    fn sections_normalised() {
        let got = normalise_sections(&[json!({"key":"checkout","enabled":false}), json!({"key":"notes","enabled":true}), json!({"key":"notes","enabled":false}), json!({"key":"settings","enabled":false})]);
        let keys: Vec<&str> = got.as_array().unwrap().iter().map(|s| s["key"].as_str().unwrap()).collect();
        assert_eq!(keys[0], "settings");
        assert_eq!(keys[1], "notes");
        assert_eq!(*keys.last().unwrap(), "paymentIcons");
        assert_eq!(got[0]["enabled"], json!(true));
    }
}
