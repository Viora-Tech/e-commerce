//! Wave "upsell" (26 Dec, unswept): the Cart drawer app's remaining calls (`cartUpsell.*`).
//!
//! - Reads TS's activity log records as changes (not in its read list, so every view writes a
//!   `store_activity` row; Rust writes the same row): `state`, `stickyCart`, `themeLook`,
//!   `drawerColours`, `carts`, `discounts`, `discount`, `analyticsCsv`, `analyticsTopProducts`.
//! - Writes: `publish` (Version A writes the reward tiers', upsell's, bundles' and quantity breaks'
//!   discounts with group 5's `write_owned`; sensitive: the step-up gate in `run` hands back while
//!   `STEP_UP_ENFORCE` is on, and the route's `write: true` hands back a role that needs approval),
//!   `unpublish`, `startTest`, `saveDiscount` (sensitive, same gates), `stopSuggestions`,
//!   `approveSuggestion`, `approveAllSuggestions`, `saveSuggestion`.
//! - Plain reads (no activity row): `previewLink`, `previewProducts`.
//!
//! Hand-backs: the live theme is an imported Liquid one (`themeLook`, `drawerColours`: TS builds
//! the theme bundle), a preview product that is short of stock with pre-orders on, in a campaign
//! or not launched yet (TS's `buyStates`), no `SETTINGS_SECRET` (`previewLink`), the app
//! discount builder's cross-field checks (TS answers Zod's issues), an app discount that is no
//! longer the app's on update (TS 500), and every input Zod refuses.
//! Still on TS: `getSuggestions`, `estimateSuggestions` (AI settings, credit estimate) and
//! `pickSuggestions` (a detached AI bulk job on the `ai-bulk` queue).
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_apps1::{cart_required, ok_true, parse_cart_settings, precondition, require, CART_MANAGER};
use super::kit_writes_apps3::{by_id, check_complete, config_of, parse_config, rows, version_b_live, DRAWER_MANAGER};
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_f::not_found;
use super::writes::{record_change, NEW_ID_SQL};
use super::zparse::safe_parse;
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};

/// The input with zod's `.default({ version: 'a' })`: no input at all reads as Version A.
fn parse_default(prog: &Value, i: &In) -> R<Value> {
    if i.raw().is_null() {
        return safe_parse(prog, &serde_json::json!({ "version": "a" })).map_err(|w| back(format!("input: {w}")))?.ok_or_else(|| back("input: zod refuses (TS answers)"));
    }
    parse_in(prog, i)
}
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use tokio_postgres::Row;
use uuid::Uuid;

const INSTALL_FIRST: &str = "Install the Cart drawer app first";

/// JS truthiness of a jsonb column (`row.live ? … : null`): SQL null and JSON null are falsy.
fn present(v: &Option<Value>) -> Option<&Value> {
    v.as_ref().filter(|x| !x.is_null())
}

/// The installed app's saved settings entry (`cartUpsellSettings` reads it the same way).
async fn settings_entry(ctx: &Ctx<'_>) -> R<Value> {
    require(ctx, "cart-upsell", INSTALL_FIRST).await
}

// ---- state ------------------------------------------------------------------------------------

struct Full {
    id: Uuid,
    name: String,
    draft: Value,
    live: Option<Value>,
    role: Option<String>,
    published_at: Option<DateTime<Utc>>,
    updated_at: DateTime<Utc>,
    traffic: Option<i32>,
}

const FULL_COLS: &str = r#""id", "name", "draft", "live", "role", "published_at", "updated_at", "traffic_percent""#;

fn full(r: &Row) -> Full {
    Full { id: r.get(0), name: r.get(1), draft: r.get(2), live: r.get(3), role: r.get(4), published_at: r.get(5), updated_at: r.get(6), traffic: r.get(7) }
}

/// `cartUpsell.state` (`cartDrawerState`).
pub async fn cu_state(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_default(zprog!("in_cu_state"), &i)?;
    cart_required(ctx).await?;
    let version = s_at(&input, "version").unwrap_or("a").to_string();
    let cart_id = match input.get("cartId") {
        Some(Value::String(_)) => Some(uid_at(&input, "cartId")?),
        _ => None,
    };
    // rust-api-ok: FULL_COLS is a fixed column list; at most two rows (unique store+role)
    let roles = query_c(ctx, &format!(r#"select {FULL_COLS} from "cart_drawer" where "cart_drawer"."role" is not null"#), &[]).await?;
    let mut a = None;
    let mut b = None;
    for r in &roles {
        let d = full(r);
        match d.role.as_deref() {
            Some("a") if a.is_none() => a = Some(d),
            Some("b") if b.is_none() => b = Some(d),
            _ => {}
        }
    }
    let row = match cart_id {
        Some(id) => {
            // rust-api-ok: FULL_COLS is a fixed column list
            let r = query_opt_c(ctx, &format!(r#"select {FULL_COLS} from "cart_drawer" where "cart_drawer"."id" = $1"#), &[&id]).await?.map(|r| full(&r));
            if r.is_none() {
                return Err(precondition("This cart was deleted"));
            }
            r
        }
        None if version == "b" => b.as_ref().map(|x| Full { id: x.id, name: x.name.clone(), draft: x.draft.clone(), live: x.live.clone(), role: x.role.clone(), published_at: x.published_at, updated_at: x.updated_at, traffic: x.traffic }),
        None => a,
    };
    let shown = if row.as_ref().and_then(|r| r.role.as_deref()) == Some("b") { "b".to_string() } else { version };
    let draft = match &row {
        Some(r) => V::J(config_of(&r.draft)?),
        None => V::Null,
    };
    let live = match row.as_ref().and_then(|r| present(&r.live)) {
        Some(l) => parse_config(l)?.map(V::J).unwrap_or(V::Null),
        None => V::Null,
    };
    let version_b = match &b {
        Some(b) => V::obj().set("id", b.id.to_string()).set("live", present(&b.live).is_some()).set("trafficPercent", b.traffic.unwrap_or(50)).build(),
        None => V::Null,
    };
    let out = V::obj()
        .set("installed", true)
        .set("version", shown)
        .set("id", row.as_ref().map(|r| r.id.to_string()))
        .set("name", row.as_ref().map(|r| r.name.clone()))
        .set("role", row.as_ref().and_then(|r| r.role.clone()))
        .set("draft", draft)
        .set("live", live)
        .set("publishedAt", row.as_ref().and_then(|r| r.published_at))
        .set("updatedAt", row.as_ref().map(|r| r.updated_at))
        .set("versionB", version_b)
        .build();
    record_change(ctx, "cartUpsell.state", &i, &out).await;
    Ok(out)
}

// ---- sticky cart, colours, theme look ----------------------------------------------------------

/// `cartUpsell.stickyCart`.
pub async fn cu_sticky_cart(ctx: &Ctx<'_>, i: In) -> R<V> {
    let entry = settings_entry(ctx).await?;
    let (parts, _) = parse_cart_settings(Some(&entry))?;
    let out = V::J(parts.get("sticky").cloned().unwrap_or(Value::Null));
    record_change(ctx, "cartUpsell.stickyCart", &i, &out).await;
    Ok(out)
}

/// `THEME_FONTS` labels and categories (core theme/fonts.ts).
const FONTS: [(&str, &str, bool); 18] = [
    ("archivo", "Archivo", false),
    ("figtree", "Figtree", false),
    ("geist", "Geist", false),
    ("inter", "Inter", false),
    ("manrope", "Manrope", false),
    ("dm-sans", "DM Sans", false),
    ("plus-jakarta-sans", "Plus Jakarta Sans", false),
    ("space-grotesk", "Space Grotesk", false),
    ("sora", "Sora", false),
    ("outfit", "Outfit", false),
    ("lexend", "Lexend", false),
    ("work-sans", "Work Sans", false),
    ("ibm-plex-sans", "IBM Plex Sans", false),
    ("playfair-display", "Playfair Display", true),
    ("fraunces", "Fraunces", true),
    ("lora", "Lora", true),
    ("instrument-serif", "Instrument Serif", true),
    ("", "", false),
];

/// `fontStack(id)`.
fn font_stack(id: &str) -> R<String> {
    let Some((_, label, serif)) = FONTS.iter().find(|(k, _, _)| !k.is_empty() && *k == id) else { return Err(back(format!("font {id}"))) };
    Ok(format!("var(--font-{id}, \"{label}\"), {}", if *serif { "serif" } else { "sans-serif" }))
}

/// `cartDrawerTheme(...).base`: our live theme's drawer colours (`drawerThemeFromTheme`); an
/// imported Liquid theme hands back (TS reads its settings through the theme bundle).
async fn theme_base(ctx: &Ctx<'_>) -> R<Map<String, Value>> {
    let main = query_opt_c(ctx, r#"select "id" from "theme" where "theme"."role" = 'main'"#, &[]).await?.map(|r| r.get::<_, Uuid>(0));
    if let Some(t) = main {
        if query_opt_c(ctx, r#"select 1 from "theme_import" where "theme_import"."theme_id" = $1"#, &[&t]).await?.is_some() {
            return Err(back("the live theme is an imported Liquid theme (TS builds its bundle)"));
        }
    }
    let legacy: Value = query_opt_c(ctx, r#"select "theme" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let theme = super::kit_batch6::live_theme_settings(ctx, &legacy).await?;
    let schemes = theme.get("schemes").and_then(Value::as_array).ok_or_else(|| back("theme without schemes"))?;
    let light = theme.get("lightScheme");
    let s = schemes.iter().find(|x| light.is_some() && x.get("id") == light).or_else(|| schemes.first()).ok_or_else(|| back("theme has no schemes"))?;
    let g = |o: &Value, k: &str| o.get(k).cloned().unwrap_or(Value::Null);
    let brand = theme.pointer("/buttons/colour").and_then(Value::as_str) == Some("brand");
    let radius = theme.pointer("/shape/buttonRadius").and_then(Value::as_f64).ok_or_else(|| back("button radius"))?;
    let rem: f64 = format!("{:.4}", radius / 16.0).parse().map_err(|_| back("radius"))?;
    let font = font_stack(theme.pointer("/fonts/body").and_then(Value::as_str).unwrap_or(""))?;
    let mut m = Map::new();
    m.insert("background".into(), g(s, "background"));
    m.insert("text".into(), g(s, "text"));
    m.insert("muted".into(), g(s, "textMuted"));
    m.insert("line".into(), g(s, "line"));
    m.insert("accent".into(), if brand { g(s, "button") } else { g(s, "text") });
    m.insert("accentText".into(), if brand { g(s, "buttonText") } else { g(s, "background") });
    m.insert("savings".into(), theme.pointer("/shared/success").cloned().unwrap_or(Value::Null));
    m.insert("font".into(), json!(font));
    m.insert("buttonRadiusRem".into(), json!(rem));
    Ok(m)
}

const COLOUR_KEYS: [(&str, &str); 4] = [("button", "accent"), ("buttonText", "accentText"), ("savings", "savings"), ("background", "background")];

/// `withDrawerColours(theme, colours)`.
fn with_colours(mut theme: Map<String, Value>, colours: &Option<Value>) -> Map<String, Value> {
    let Some(c) = colours else { return theme };
    if c.get("useTheme").and_then(Value::as_bool).unwrap_or(true) {
        return theme;
    }
    for (k, target) in COLOUR_KEYS {
        if let Some(v) = c.get(k).filter(|v| !v.is_null()) {
            theme.insert(target.to_string(), v.clone());
        }
    }
    theme
}

/// `cartUpsell.themeLook`.
pub async fn cu_theme_look(ctx: &Ctx<'_>, i: In) -> R<V> {
    let entry = settings_entry(ctx).await?;
    let (_, colours) = parse_cart_settings(Some(&entry))?;
    let base = theme_base(ctx).await?;
    let out = V::J(Value::Object(with_colours(base, &colours)));
    record_change(ctx, "cartUpsell.themeLook", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.drawerColours`.
pub async fn cu_drawer_colours(ctx: &Ctx<'_>, i: In) -> R<V> {
    let entry = settings_entry(ctx).await?;
    let (_, colours) = parse_cart_settings(Some(&entry))?;
    let base = theme_base(ctx).await?;
    let out = V::obj().set("colours", V::J(colours.unwrap_or(Value::Null))).set("theme", V::J(Value::Object(base))).build();
    record_change(ctx, "cartUpsell.drawerColours", &i, &out).await;
    Ok(out)
}

// ---- carts list -------------------------------------------------------------------------------

/// `cartUpsell.carts`: every cart (`listDrawerCarts`) and, with a period, each one's numbers.
pub async fn cu_carts(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    if !(raw.is_null() || raw.is_object()) {
        return Err(back("input not an object (TS answers)"));
    }
    let date = |k: &str| -> R<Option<DateTime<Utc>>> {
        match raw.get(k) {
            None => Ok(None),
            Some(Value::Null) => Err(back("null date: z.coerce.date() reads it as 1970")),
            Some(_) => super::kit_batch8::coerce_date(&i, k).map(Some),
        }
    };
    let from = date("from")?;
    let to = date("to")?;
    if let (Some(f), Some(t)) = (from, to) {
        if !(t > f && (t - f).num_milliseconds() <= 366 * 86_400_000) {
            return Err(back("refine refused (TS answers)"));
        }
    }
    cart_required(ctx).await?;
    // rust-api-ok: the store's carts (20 at most), RLS-scoped
    let rs = query_c(ctx, r#"select "id", "name", "role", "live" is not null and "live" <> 'null'::jsonb, "traffic_percent", "draft", "updated_at", "published_at" from "cart_drawer" order by "cart_drawer"."updated_at" desc"#, &[]).await?;
    let mut list: Vec<(u8, V)> = Vec::new();
    for r in &rs {
        let role: Option<String> = r.get(2);
        let draft = config_of(&r.get::<_, Value>(5))?;
        let rank = match role.as_deref() {
            Some("a") => 0,
            Some("b") => 1,
            _ => 2,
        };
        let traffic: Option<i32> = r.get(4);
        let item = V::obj()
            .set("id", r.get::<_, Uuid>(0).to_string())
            .set("name", r.get::<_, String>(1))
            .set("role", role.clone())
            .set("live", role.is_some() && r.get::<_, bool>(3))
            .set("trafficPercent", if role.as_deref() == Some("b") { V::I(traffic.unwrap_or(50) as i64) } else { V::Null })
            .set("layout", V::J(draft.pointer("/settings/layout").cloned().unwrap_or(Value::Null)))
            .set("updatedAt", r.get::<_, DateTime<Utc>>(6))
            .set("publishedAt", r.get::<_, Option<DateTime<Utc>>>(7))
            .build();
        list.push((rank, item));
    }
    // Array.prototype.sort is stable: rank only.
    list.sort_by_key(|(k, _)| *k);
    let stats = match (from, to) {
        (Some(f), Some(t)) => super::kit_batch12::cart_upsell_cart_stats(ctx, f, t).await?,
        _ => V::obj().build(),
    };
    let out = V::obj().set("carts", V::A(list.into_iter().map(|(_, v)| v).collect())).set("stats", stats).build();
    record_change(ctx, "cartUpsell.carts", &i, &out).await;
    Ok(out)
}

// ---- app discounts ----------------------------------------------------------------------------

/// `appDiscountForm(row)`: a stored app discount back as the builder's form.
fn app_form(title: &str, code: Option<&str>, ty: &str, method: &str, value: i32, min_sub: Option<i32>, min_qty: Option<i32>, applies: &str, ids: &Value) -> Value {
    let mut triggers: Vec<Value> = Vec::new();
    let gift = ty == "gift";
    if !gift && (applies == "products" || applies == "collections") {
        triggers.push(json!({ "kind": applies, "ids": ids }));
    }
    if let Some(p) = min_sub.filter(|p| *p != 0) {
        triggers.push(json!({ "kind": "cartTotal", "paise": p }));
    }
    if let Some(q) = min_qty.filter(|q| *q != 0) {
        triggers.push(json!({ "kind": "cartQuantity", "quantity": q }));
    }
    let reward = if gift {
        json!({ "kind": "gift", "productId": ids.get(0).cloned().unwrap_or(json!("")) })
    } else if method == "free_shipping" {
        json!({ "kind": "freeShipping" })
    } else if method == "fixed" {
        json!({ "kind": "fixed", "paise": value })
    } else {
        json!({ "kind": "percent", "value": value })
    };
    json!({ "title": title, "code": code.unwrap_or(""), "triggers": triggers, "reward": reward })
}

const APP_COLS: &str = r#""id", "title", "code", "status", "type", "method", "value", "min_subtotal_paise", "min_quantity", "applies_to", "applies_to_ids", "used_count", "updated_at""#;

fn form_of(r: &Row) -> Value {
    let ids: Value = r.get::<_, Option<Value>>(10).unwrap_or(json!([]));
    app_form(&r.get::<_, String>(1), r.get::<_, Option<String>>(2).as_deref(), &r.get::<_, String>(4), &r.get::<_, String>(5), r.get(6), r.get(7), r.get(8), &r.get::<_, String>(9), &ids)
}

/// `cartUpsell.discounts`: every app discount (newest first) and the combinations they take.
pub async fn cu_discounts(ctx: &Ctx<'_>, i: In) -> R<V> {
    let entry = settings_entry(ctx).await?;
    // rust-api-ok: APP_COLS is a fixed column list; the app's own discounts
    let rs = query_c(ctx, &format!(r#"select {APP_COLS} from "discount" where "discount"."managed_by" = $1 order by "discount"."updated_at" desc"#), &[&CART_MANAGER]).await?;
    let list: Vec<V> = rs
        .iter()
        .map(|r| {
            V::obj()
                .set("id", r.get::<_, Uuid>(0).to_string())
                .set("title", r.get::<_, String>(1))
                .set("code", r.get::<_, Option<String>>(2))
                .set("live", r.get::<_, String>(3) == "active")
                .set("form", V::J(form_of(r)))
                .set("usedCount", r.get::<_, i32>(11))
                .set("updatedAt", r.get::<_, DateTime<Utc>>(12))
                .build()
        })
        .collect();
    let (parts, _) = parse_cart_settings(Some(&entry))?;
    let out = V::obj().set("discounts", V::A(list)).set("combinesWith", V::J(parts.get("combinesWith").cloned().unwrap_or(Value::Null))).build();
    record_change(ctx, "cartUpsell.discounts", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.discount`: one app discount as the builder's form.
pub async fn cu_discount(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    cart_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    // rust-api-ok: APP_COLS is a fixed column list; one row by id
    let row = query_opt_c(ctx, &format!(r#"select {APP_COLS} from "discount" where ("discount"."id" = $1 and "discount"."managed_by" = $2)"#), &[&id, &CART_MANAGER]).await?;
    let Some(r) = row else { return Err(not_found("Discount not found")) };
    let out = V::obj().set("form", V::J(form_of(&r))).set("live", r.get::<_, String>(3) == "active").build();
    record_change(ctx, "cartUpsell.discount", &i, &out).await;
    Ok(out)
}

/// `AppDiscountFormSchema`'s superRefine: one scope trigger and one goal trigger at most; free
/// shipping and gifts only with a goal.
fn form_refine_ok(form: &Value) -> bool {
    let kinds: Vec<&str> = form.get("triggers").and_then(Value::as_array).map(|a| a.iter().filter_map(|t| t.get("kind").and_then(Value::as_str)).collect()).unwrap_or_default();
    let scopes = kinds.iter().filter(|k| **k == "products" || **k == "collections").count();
    let goals = kinds.iter().filter(|k| **k == "cartTotal" || **k == "cartQuantity").count();
    if scopes > 1 || goals > 1 {
        return false;
    }
    let reward = form.pointer("/reward/kind").and_then(Value::as_str).unwrap_or("");
    !((reward == "freeShipping" || reward == "gift") && scopes > 0)
}

/// `toAppDiscountInput(form, combinesWith, status)`.
fn to_app_input(form: &Value, combines: &Value, status: &str) -> Value {
    let triggers = form.get("triggers").and_then(Value::as_array).cloned().unwrap_or_default();
    let find = |k: &str| triggers.iter().find(|t| t.get("kind").and_then(Value::as_str) == Some(k)).cloned();
    let scope = triggers.iter().find(|t| matches!(t.get("kind").and_then(Value::as_str), Some("products" | "collections"))).cloned();
    let code = form.get("code").and_then(Value::as_str).unwrap_or("");
    let mut m = Map::new();
    m.insert("title".into(), form.get("title").cloned().unwrap_or(Value::Null));
    m.insert("kind".into(), json!(if code.is_empty() { "automatic" } else { "code" }));
    m.insert("code".into(), if code.is_empty() { Value::Null } else { json!(code) });
    m.insert("minSubtotalPaise".into(), find("cartTotal").and_then(|t| t.get("paise").cloned()).unwrap_or(Value::Null));
    m.insert("minQuantity".into(), find("cartQuantity").and_then(|t| t.get("quantity").cloned()).unwrap_or(Value::Null));
    m.insert("appliesTo".into(), json!("all"));
    m.insert("appliesToIds".into(), json!([]));
    m.insert("shippingStates".into(), json!([]));
    m.insert("customerEligibility".into(), json!("all"));
    m.insert("eligibleIds".into(), json!([]));
    m.insert("combinesWith".into(), combines.clone());
    m.insert("status".into(), json!(status));
    let r = form.get("reward").cloned().unwrap_or(Value::Null);
    match r.get("kind").and_then(Value::as_str) {
        Some("gift") => {
            m.insert("type".into(), json!("gift"));
            m.insert("method".into(), json!("percent"));
            m.insert("value".into(), json!(10_000));
            m.insert("appliesTo".into(), json!("products"));
            m.insert("appliesToIds".into(), json!([r.get("productId").cloned().unwrap_or(Value::Null)]));
        }
        Some("freeShipping") => {
            m.insert("type".into(), json!("shipping"));
            m.insert("method".into(), json!("free_shipping"));
            m.insert("value".into(), json!(0));
        }
        kind => {
            if let Some(s) = &scope {
                m.insert("appliesTo".into(), s.get("kind").cloned().unwrap_or(Value::Null));
                m.insert("appliesToIds".into(), s.get("ids").cloned().unwrap_or(json!([])));
            }
            m.insert("type".into(), json!(if scope.is_some() { "products" } else { "order" }));
            if kind == Some("percent") {
                m.insert("method".into(), json!("percent"));
                m.insert("value".into(), r.get("value").cloned().unwrap_or(Value::Null));
            } else {
                m.insert("method".into(), json!("fixed"));
                m.insert("value".into(), r.get("paise").cloned().unwrap_or(Value::Null));
            }
        }
    }
    Value::Object(m)
}

/// `cartUpsell.saveDiscount` (`saveAppDiscount`): the builder saved as one of our discounts,
/// `managed_by = 'cart-upsell-discount'`; Publish & exit makes it active. Changes prices: the
/// route is sensitive (step-up gate in `run`) and a write (approval check).
pub async fn cu_save_discount(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_save_discount"), &i)?;
    let form = input.get("form").cloned().unwrap_or(Value::Null);
    if !form_refine_ok(&form) {
        return Err(back("AppDiscountFormSchema superRefine refused (TS answers Zod's issues)"));
    }
    let entry = settings_entry(ctx).await?;
    let id = match input.get("id") {
        Some(Value::String(_)) => Some(uid_at(&input, "id")?),
        _ => None,
    };
    let publish = input.get("publish").and_then(Value::as_bool).unwrap_or(false);
    let (parts, _) = parse_cart_settings(Some(&entry))?;
    let combines = parts.get("combinesWith").cloned().unwrap_or(json!({ "products": false, "order": false, "shipping": false }));
    let raw = to_app_input(&form, &combines, if publish { "active" } else { "disabled" });
    let Some(d) = safe_parse(zprog!("in_discounts_create"), &raw).map_err(back)? else {
        return Err(back("DiscountInputSchema refused the app discount (TS throws)"));
    };
    super::kit_writes_g::discount_refine(&d).map_err(|_| back("DiscountInputSchema refine refused (TS throws)"))?;
    let r = super::kit_writes_g::to_row(&d);
    super::kit_writes_g::assert_code_free(ctx, &r.code, id).await?;
    let store = ctx.scope.member.store_id;
    let at = now();
    let none_ts: Option<DateTime<Utc>> = None;
    let p: [&(dyn tokio_postgres::types::ToSql + Sync); 26] = [
        &store, &r.title, &r.kind, &r.code, &r.method, &r.value, &r.min_subtotal, &r.min_quantity, &r.applies_to, &r.applies_to_ids, &r.product_values, &r.ty, &r.bxgy, &r.combos,
        &r.shipping_states, &r.max_shipping, &r.eligibility, &r.eligible_ids, &r.combines_with, &r.usage_limit, &r.usage_per_customer, &none_ts, &none_ts, &r.status, &at, &CART_MANAGER,
    ];
    let saved: Uuid = match id {
        None => query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "discount" ("id", "store_id", "title", "kind", "code", "method", "value", "min_subtotal_paise", "min_quantity", "applies_to", "applies_to_ids", "product_values", "type", "bxgy", "combos", "shipping_states", "max_shipping_paise", "customer_eligibility", "eligible_ids", "combines_with", "usage_limit", "usage_per_customer", "starts_at", "ends_at", "status", "updated_at", "managed_by") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26) returning "id""#),
            &p,
        )
        .await?
        .get(0),
        Some(id) => {
            let mut q: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = p.to_vec();
            q.push(&id);
            let row = query_opt_c(
                ctx,
                r#"update "discount" set "store_id" = $1, "title" = $2, "kind" = $3, "code" = $4, "method" = $5, "value" = $6, "min_subtotal_paise" = $7, "min_quantity" = $8, "applies_to" = $9, "applies_to_ids" = $10, "product_values" = $11, "type" = $12, "bxgy" = $13, "combos" = $14, "shipping_states" = $15, "max_shipping_paise" = $16, "customer_eligibility" = $17, "eligible_ids" = $18, "combines_with" = $19, "usage_limit" = $20, "usage_per_customer" = $21, "starts_at" = $22, "ends_at" = $23, "status" = $24, "updated_at" = $25, "managed_by" = $26 where ("discount"."id" = $27 and "discount"."managed_by" = $26) returning "id""#,
                &q,
            )
            .await?;
            match row {
                Some(r) => r.get(0),
                None => return Err(back("Discount not found (TS throws a 500)")),
            }
        }
    };
    let out = V::obj().set("id", saved.to_string()).build();
    record_change(ctx, "cartUpsell.saveDiscount", &i, &out).await;
    Ok(out)
}

// ---- publish, unpublish, A/B ------------------------------------------------------------------

/// `disableOwnedExcept(ctx, keep)`.
async fn disable_owned_except(ctx: &Ctx<'_>, keep: &HashSet<String>) -> R<()> {
    // rust-api-ok: the drawer's active discounts (one per tier/offer)
    let on: Vec<(Uuid, String)> = query_c(ctx, r#"select "id", "id"::text from "discount" where ("discount"."managed_by" = $1 and "discount"."status" = 'active')"#, &[&DRAWER_MANAGER]).await?.iter().map(|r| (r.get(0), r.get(1))).collect();
    for (d, text) in on {
        if keep.contains(&text) {
            continue;
        }
        exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now(), &d]).await?;
    }
    Ok(())
}

/// `cartUpsell.publish` (`publishCartDrawer`): sensitive (money).
pub async fn cu_publish(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_default(zprog!("in_cu_publish"), &i)?;
    cart_required(ctx).await?;
    let version = s_at(&input, "version").unwrap_or("a").to_string();
    let (a, b) = rows(ctx).await?;
    let Some(a) = a else { return Err(precondition("Set up the cart drawer first")) };
    let at = now();
    let live = if version == "b" {
        let Some(b) = b else { return Err(precondition("Start an A/B test first")) };
        let a_live = match present(&a.live) {
            Some(l) => parse_config(l)?,
            None => None,
        };
        let Some(a_live) = a_live else { return Err(precondition("Publish Version A first")) };
        let draft = config_of(&b.draft)?;
        check_complete(&draft)?;
        let live = version_b_live(&draft, &a_live);
        exec_c(ctx, r#"update "cart_drawer" set "live" = $1, "published_at" = $2, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&live, &at, &b.id]).await?;
        live
    } else {
        let draft = config_of(&a.draft)?;
        check_complete(&draft)?;
        let plan = super::kit_writes_apps5::owned_plan(&draft)?;
        let b_draft = match b.as_ref().filter(|b| present(&b.live).is_some()) {
            Some(b) => Some(config_of(&b.draft)?),
            None => None,
        };
        let (live, keep) = super::kit_writes_apps5::write_owned(ctx, &draft, plan).await?;
        disable_owned_except(ctx, &keep).await?;
        let at = now();
        exec_c(ctx, r#"update "cart_drawer" set "draft" = $1, "live" = $1, "published_at" = $2, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&live, &at, &a.id]).await?;
        if let (Some(b), Some(bd)) = (b.as_ref(), b_draft) {
            exec_c(ctx, r#"update "cart_drawer" set "live" = $1, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&version_b_live(&bd, &live), &at, &b.id]).await?;
        }
        live
    };
    let out = V::J(live);
    record_change(ctx, "cartUpsell.publish", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.unpublish` (`unpublishCartDrawer`).
pub async fn cu_unpublish(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_default(zprog!("in_cu_publish"), &i)?;
    cart_required(ctx).await?;
    let version = s_at(&input, "version").unwrap_or("a").to_string();
    let (a, b) = rows(ctx).await?;
    let mut stop = false;
    if version == "a" {
        match &a {
            None => stop = true,
            Some(a) => {
                disable_owned_except(ctx, &HashSet::new()).await?;
                exec_c(ctx, r#"update "cart_drawer" set "live" = null, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&now(), &a.id]).await?;
            }
        }
    }
    if !stop {
        if let Some(b) = &b {
            exec_c(ctx, r#"update "cart_drawer" set "live" = null, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&now(), &b.id]).await?;
        }
    }
    let out = ok_true();
    record_change(ctx, "cartUpsell.unpublish", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.startTest` (`createVersionB` without a cart): Version B as a copy of A's draft.
pub async fn cu_start_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    cart_required(ctx).await?;
    let (a, b) = rows(ctx).await?;
    let Some(a) = a else { return Err(precondition("Set up the cart drawer first")) };
    let id = match b {
        Some(b) => b.id,
        None => {
            let draft = config_of(&a.draft)?;
            let created = std::cmp::max(now(), a.created_at + chrono::Duration::milliseconds(1));
            query_one_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "cart_drawer" ("id", "store_id", "name", "draft", "role", "traffic_percent", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, 'b', 50, $4) returning "id""#),
                &[&ctx.scope.member.store_id, &format!("{} (B)", a.name), &draft, &created],
            )
            .await?
            .get(0)
        }
    };
    let out = V::obj().set("id", id.to_string()).build();
    record_change(ctx, "cartUpsell.startTest", &i, &out).await;
    Ok(out)
}

// ---- preview link and products ----------------------------------------------------------------

const PREVIEW_TTL_MS: i64 = 24 * 60 * 60_000;

/// `cartUpsell.previewLink` (`cartPreviewToken` + `storefrontOriginFor`).
pub async fn cu_preview_link(ctx: &Ctx<'_>, i: In) -> R<V> {
    use base64::Engine;
    use hmac::{Hmac, Mac};
    let input = parse_in(zprog!("in_cu_preview_link"), &i)?;
    cart_required(ctx).await?;
    let version = s_at(&input, "version").unwrap_or("a").to_string();
    let (a, b) = rows(ctx).await?;
    let row = match input.get("cartId") {
        Some(Value::String(_)) => by_id(ctx, &uid_at(&input, "cartId")?).await?,
        _ if version == "b" => b,
        _ => a,
    };
    let Some(row) = row else { return Err(precondition("Set up the cart drawer first")) };
    let Some(secret) = ctx.keys.current.as_deref() else { return Err(back("no SETTINGS_SECRET")) };
    let at = now();
    let expires = at + chrono::Duration::milliseconds(PREVIEW_TTL_MS);
    let body = format!("{}.{}", row.id, expires.timestamp_millis());
    let mut mac = Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).map_err(|_| back("hmac"))?;
    mac.update(format!("cart-drawer-preview:{body}").as_bytes());
    let token = format!("{body}.{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()));
    let origin = super::drafts::storefront_origin(ctx).await?;
    // encodeURIComponent leaves the token as it is (hex, digits, '.', '-', '_').
    Ok(V::obj().set("url", format!("{origin}/cart-preview?t={token}")).set("expiresAt", expires).build())
}

/// `cartUpsell.previewProducts` (`cartPreviewProducts` → `productCards(..., { preorder: true })`):
/// in stock, or short with no pre-order of any kind; anything `buyStates` decides with
/// campaigns, pre-order settings or a launch date hands back.
pub async fn cu_preview_products(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_preview_products"), &i)?;
    cart_required(ctx).await?;
    let mut ids: Vec<Uuid> = Vec::new();
    for v in input.get("ids").and_then(Value::as_array).cloned().unwrap_or_default() {
        ids.push(uid(v.as_str().unwrap_or(""))?);
    }
    if ids.is_empty() {
        // rust-api-ok: POOL (12) newest products
        ids = query_c(ctx, r#"select "id" from "product" where "product"."status" = 'active' order by "product"."created_at" desc limit 12"#, &[]).await?.iter().map(|r| r.get(0)).collect();
    }
    let mut unique: Vec<Uuid> = Vec::new();
    for x in ids {
        if !unique.contains(&x) {
            unique.push(x);
        }
    }
    if unique.is_empty() {
        return Ok(V::A(vec![]));
    }
    let rs = query_c(
        ctx,
        r#"select "variant"."id", "variant"."price_paise", "variant"."track_inventory", "product"."is_gift_card", "product"."launch_at", "product"."preorder_campaign_id" is not null, "product"."preorder_enabled", "variant"."preorder_override" is not null and "variant"."preorder_override" <> 'null'::jsonb, "product"."id", "product"."handle", "product"."title", "variant"."title", "variant"."mrp_paise", "s"."on_hand", "s"."reserved"
           from "product" inner join "variant" on "variant"."product_id" = "product"."id"
           left join (select "inventory_level"."variant_id", sum("inventory_level"."on_hand")::int as "on_hand", sum("inventory_level"."reserved")::int as "reserved" from "inventory_level" inner join "variant" on "variant"."id" = "inventory_level"."variant_id" where ("inventory_level"."fulfils_online" = true and "variant"."product_id" = any($1)) group by "inventory_level"."variant_id") "s" on "s"."variant_id" = "variant"."id"
           where ("product"."id" = any($1) and "product"."status" = 'active' and "variant"."hidden_on_store" = false and "variant"."archived_at" is null) order by "variant"."position" asc"#,
        &[&unique],
    )
    .await?;
    let pics = query_c(
        ctx,
        r#"select "product_media"."product_id", "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where "product_media"."product_id" = any($1) order by "product_media"."position" asc"#,
        &[&unique],
    )
    .await?;
    let mut image: HashMap<Uuid, String> = HashMap::new();
    for p in &pics {
        image.entry(p.get(0)).or_insert_with(|| p.get(1));
    }
    let at = Utc::now();
    struct Card {
        handle: String,
        title: String,
        compare: Option<i32>,
        variants: Vec<V>,
    }
    let mut cards: HashMap<Uuid, Card> = HashMap::new();
    for r in &rs {
        let Some(price) = r.get::<_, Option<i32>>(1) else { continue };
        let launch: Option<DateTime<Utc>> = r.get(4);
        let (campaign, pre_on, override_set): (bool, bool, bool) = (r.get(5), r.get(6), r.get(7));
        if campaign {
            return Err(back("a product in a pre-order campaign (TS buyStates)"));
        }
        let launched = launch.map_or(true, |l| at >= l);
        if !launched {
            return Err(back("a product not launched yet (TS buyStates)"));
        }
        let tracked = r.get::<_, bool>(2) && !r.get::<_, bool>(3);
        let free = (r.get::<_, Option<i32>>(13).unwrap_or(0) as i64 - r.get::<_, Option<i32>>(14).unwrap_or(0) as i64).max(0);
        let short = tracked && free < 1;
        if short && (pre_on || override_set) {
            return Err(back("a short variant with pre-orders on (TS buyStates)"));
        }
        let pid: Uuid = r.get(8);
        let mrp: Option<i32> = r.get(12);
        let card = cards.entry(pid).or_insert_with(|| Card { handle: r.get(9), title: r.get(10), compare: None, variants: Vec::new() });
        card.variants.push(V::obj().set("id", r.get::<_, Uuid>(0).to_string()).set("title", r.get::<_, String>(11)).set("pricePaise", price).set("available", !short).build());
        if card.compare.is_none() {
            if let Some(m) = mrp.filter(|m| *m > price) {
                card.compare = Some(m);
            }
        }
    }
    let mut out = Vec::new();
    for id in unique {
        if let Some(c) = cards.remove(&id) {
            out.push(
                V::obj()
                    .set("productId", id.to_string())
                    .set("handle", c.handle)
                    .set("title", c.title)
                    .set("imageUrl", image.get(&id).cloned())
                    .set("compareAtPaise", c.compare)
                    .set("variants", V::A(c.variants))
                    .build(),
            );
        }
    }
    Ok(V::A(out))
}

// ---- analytics extras -------------------------------------------------------------------------

/// `cartUpsell.analyticsCsv`.
pub async fn cu_analytics_csv(ctx: &Ctx<'_>, i: In) -> R<V> {
    let csv = super::kit_batch12::cart_upsell_csv(ctx, &i).await?;
    let out = V::obj().set("csv", csv).build();
    record_change(ctx, "cartUpsell.analyticsCsv", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.analyticsTopProducts` (`cartUpsellTopProducts`).
pub async fn cu_analytics_top(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (from, to, _, _, carts) = super::kit_batch12::cart_range(&i)?;
    cart_required(ctx).await?;
    let ids: Option<String> = carts.filter(|c| !c.is_empty()).map(|c| format!("{{{}}}", c.join(",")));
    let sid = ctx.scope.member.store_id;
    let (start, end) = (crate::rpc::iso(&from), crate::rpc::iso(&to));
    let rs = query_c(
        ctx,
        r#"with adds as (
      select e.product_id, e.cart_id, e.variant_id, sum(e.quantity) as qty
      from cart_upsell_event e
      where e.store_id = $1 and e.kind = 'add' and e.cart_id is not null
        and e.product_id is not null
        and e.created_at >= $2::text::timestamptz and e.created_at < $3::text::timestamptz and ($4::text is null or e.drawer_id::text = any($4::text::text[]))
      group by 1, 2, 3
    ), matched as (
      select a.product_id, o.id as order_id,
        least(sum(l.quantity), max(a.qty)) * max(l.unit_price_paise) as revenue
      from adds a
      join "order" o on o.cart_id = a.cart_id and o.store_id = $1
        and o.status in ('open', 'completed') and not o.is_test
      join order_line l on l.order_id = o.id and l.variant_id = a.variant_id
      group by a.product_id, o.id, a.variant_id
    )
    select m.product_id::text as product_id, coalesce(p.title, '') as title,
      count(distinct m.order_id)::float8 as orders, sum(m.revenue)::float8 as revenue
    from matched m left join product p on p.id = m.product_id
    group by 1, 2 order by sum(m.revenue) desc limit 5"#,
        &[&sid, &start, &end, &ids],
    )
    .await?;
    let list: Vec<V> = rs
        .iter()
        .map(|r| {
            let n = |k: usize| r.get::<_, Option<f64>>(k).filter(|x| x.is_finite()).unwrap_or(0.0);
            V::obj().set("productId", r.get::<_, String>(0)).set("title", r.get::<_, String>(1)).set("orders", V::F(n(2))).set("revenuePaise", V::F(n(3))).build()
        })
        .collect();
    let out = V::A(list);
    record_change(ctx, "cartUpsell.analyticsTopProducts", &i, &out).await;
    Ok(out)
}

// ---- suggestions ------------------------------------------------------------------------------

fn refused_picks(msg: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg).with_data(json!({ "reason": "CART_SUGGESTIONS_PICKS" })))
}

/// `cartUpsell.stopSuggestions` (`latestSuggestionRun` + `cancelAiJob`).
pub async fn cu_stop_suggestions(ctx: &Ctx<'_>, i: In) -> R<V> {
    cart_required(ctx).await?;
    let run = query_opt_c(ctx, r#"select "id" from "ai_job" where "ai_job"."kind" = 'cartSuggestions' order by "ai_job"."created_at" desc limit 1"#, &[]).await?.map(|r| r.get::<_, Uuid>(0));
    let mut stopped = false;
    if let Some(id) = run {
        let at = now();
        let hit = query_opt_c(
            ctx,
            r#"update "ai_job" set "status" = 'cancelled', "finished_at" = $1, "updated_at" = $1 where ("ai_job"."id" = $2 and "ai_job"."kind" = 'cartSuggestions' and "ai_job"."status" in ('queued', 'running')) returning "id""#,
            &[&at, &id],
        )
        .await?;
        if hit.is_some() {
            exec_c(ctx, r#"update "ai_job_item" set "status" = 'skipped', "updated_at" = $1 where ("ai_job_item"."job_id" = $2 and "ai_job_item"."status" = 'pending')"#, &[&now(), &id]).await?;
            stopped = true;
        }
    }
    let out = V::obj().set("stopped", stopped).build();
    record_change(ctx, "cartUpsell.stopSuggestions", &i, &out).await;
    Ok(out)
}

/// `approveWhere(ctx, userId, which)`: the picks still on sale and not on Never suggest go live.
async fn approve_where(ctx: &Ctx<'_>, which: &str, p: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> R<usize> {
    let sql = format!(
        r#"with checked as (
      select cs.id, jsonb_agg(e.pick order by e.n) as picks
      from "cart_suggestion" cs
      join "product" own on own.id = cs.product_id and own.status = 'active'
      cross join lateral jsonb_array_elements(cs.picks) with ordinality as e(pick, n)
      join "product" p on p.id = (e.pick->>'productId')::uuid and p.status = 'active'
      where {which} and p.id <> cs.product_id
        and not exists (select 1 from "cart_suggestion_never" nv where nv.product_id = p.id)
      group by cs.id
    )
    update "cart_suggestion" cs
    set picks = checked.picks, live = checked.picks, status = 'live', check_note = null,
        approved_at = now(), approved_by = $1, updated_at = now()
    from checked where cs.id = checked.id
    returning cs.product_id"#
    );
    // rust-api-ok: `which` is one of two fixed conditions with placeholders
    Ok(query_c(ctx, &sql, p).await?.len())
}

/// `cartUpsell.approveSuggestion`.
pub async fn cu_approve_suggestion(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_keep_approved"), &i)?;
    cart_required(ctx).await?;
    let p = uid_at(&input, "productId")?;
    let user = ctx.session.user_id.clone();
    let done = approve_where(ctx, "cs.product_id = $2 and cs.status in ('to_check', 'needs_look')", &[&user, &p]).await?;
    if done == 0 {
        return Err(refused_picks("None of these picks are on sale any more. Pick again or choose them yourself."));
    }
    let out = ok_true();
    record_change(ctx, "cartUpsell.approveSuggestion", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.approveAllSuggestions`: "To check" as of the page's `asOf`.
pub async fn cu_approve_all(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let as_of = super::kit_batch8::coerce_date(&i, "asOf")?;
    cart_required(ctx).await?;
    let user = ctx.session.user_id.clone();
    let iso = crate::rpc::iso(&as_of);
    let done = approve_where(ctx, "cs.status = 'to_check' and cs.picked_at <= $2::text::timestamptz", &[&user, &iso]).await?;
    let out = V::obj().set("approved", done as i64).build();
    record_change(ctx, "cartUpsell.approveAllSuggestions", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.saveSuggestion` (`saveEditedSuggestion`): the merchant's own list, live at once.
pub async fn cu_save_suggestion(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_save_suggestion"), &i)?;
    cart_required(ctx).await?;
    let product = uid_at(&input, "productId")?;
    let mut ids: Vec<Uuid> = Vec::new();
    for v in input.get("productIds").and_then(Value::as_array).cloned().unwrap_or_default() {
        let x = uid(v.as_str().unwrap_or(""))?;
        if x != product && !ids.contains(&x) {
            ids.push(x);
        }
    }
    ids.truncate(8);
    let own = query_opt_c(ctx, r#"select 1 from "product" where ("product"."id" = $1 and ("product"."status" = 'active' and "product"."is_gift_card" = false and "product"."is_system_test" = false))"#, &[&product]).await?;
    let titles: HashMap<Uuid, (String, bool)> = if ids.is_empty() {
        HashMap::new()
    } else {
        query_c(ctx, r#"select "id", "title", "status" = 'active' from "product" where "product"."id" = any($1)"#, &[&ids]).await?.iter().map(|r| (r.get(0), (r.get(1), r.get(2)))).collect()
    };
    let never: HashSet<Uuid> = query_c(ctx, r#"select "product_id" from "cart_suggestion_never""#, &[]).await?.iter().map(|r| r.get(0)).collect();
    if own.is_none() {
        return Err(refused_picks("This product is not on sale."));
    }
    let title_of = |id: &Uuid| titles.get(id).map(|t| t.0.clone()).unwrap_or_else(|| "A product".into());
    if let Some(blocked) = ids.iter().find(|x| never.contains(x)) {
        return Err(refused_picks(&format!("\"{}\" is on your Never suggest list.", title_of(blocked))));
    }
    if let Some(off) = ids.iter().find(|x| !titles.get(x).is_some_and(|t| t.1)) {
        return Err(refused_picks(&format!("\"{}\" is not on sale. Remove it first.", title_of(off))));
    }
    let row = query_opt_c(ctx, r#"select "picks", "live" from "cart_suggestion" where "cart_suggestion"."product_id" = $1"#, &[&product]).await?;
    let mut known: HashMap<String, Value> = HashMap::new();
    if let Some(r) = &row {
        let live: Option<Value> = r.get(1);
        let picks: Option<Value> = r.get(0);
        for list in [live, picks].into_iter().flatten() {
            for p in list.as_array().cloned().unwrap_or_default() {
                if let Some(k) = p.get("productId").and_then(Value::as_str) {
                    known.insert(k.to_string(), p.clone());
                }
            }
        }
    }
    let picks: Vec<Value> = ids.iter().map(|id| known.get(&id.to_string()).cloned().unwrap_or_else(|| json!({ "productId": id.to_string(), "reason": "" }))).collect();
    let status = if picks.is_empty() { "nothing_fits" } else { "live" };
    let picks_v = Value::Array(picks.clone());
    let live_v: Option<Value> = if picks.is_empty() { None } else { Some(picks_v.clone()) };
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    exec_c(ctx, &format!(r#"insert into "cart_suggestion" ("id", "store_id", "product_id") values ({NEW_ID_SQL}, $1, $2) on conflict do nothing"#), &[&ctx.scope.member.store_id, &product]).await?;
    let at = now();
    exec_c(
        ctx,
        r#"update "cart_suggestion" set "picks" = $1, "live" = $2, "status" = $3, "check_note" = null, "edited" = true, "approved_at" = $4, "approved_by" = $5, "updated_at" = $4 where "cart_suggestion"."product_id" = $6"#,
        &[&picks_v, &live_v, &status, &at, &ctx.session.user_id, &product],
    )
    .await?;
    let out = ok_true();
    record_change(ctx, "cartUpsell.saveSuggestion", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_form_round_trip() {
        let form = json!({ "title": "Ten off", "code": "", "triggers": [{ "kind": "cartTotal", "paise": 100000 }], "reward": { "kind": "percent", "value": 1000 } });
        assert!(form_refine_ok(&form));
        let input = to_app_input(&form, &json!({ "products": false, "order": false, "shipping": false }), "active");
        assert_eq!(input["type"], "order");
        assert_eq!(input["minSubtotalPaise"], 100000);
        let back = app_form("Ten off", None, "order", "percent", 1000, Some(100000), None, "all", &json!([]));
        assert_eq!(back, form);
        let bad = json!({ "triggers": [{ "kind": "products", "ids": [] }], "reward": { "kind": "gift" } });
        assert!(!form_refine_ok(&bad));
        assert!(font_stack("dm-sans").unwrap().starts_with("var(--font-dm-sans, \"DM Sans\")"));

    }
}
