//! `notifications.branding` (services/notifications.service.ts) and the Search & discovery writes (`search.boosts.setRules`,
//! `setPins`, `search.recommendations.set`, `search.filters.set`; routers/search.ts, core
//! discovery/service.ts, discovery/recommendations.ts, catalog/filter-settings.ts). Plain database
//! work: no outside calls. (`notifications.overview`, `emailSuppressions` and `search.synonyms.set`
//! live in kit_writes_marketing2.rs, kit_writes_content10.rs and kit_writes_apps8.rs.)
//!
//! Left on TS: `notifications.preview`, `previewDesign`, `previewBranding` and `sendTest` all draw
//! the email with `renderEmail` (React Email / MJML), which Rust does not have.
//!
//! Hands back (before anything is written): a pin search term whose 100-character cut would split
//! an emoji (JS keeps a lone surrogate), product
//! ids not in lower-case form, recommendation picks for a product that is not in the store (TS fails on the foreign key), pins or picks in an order the database leaves open.
use super::kit_writes_a::parse_in;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::Value;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn strs(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

// ---- notifications.branding ------------------------------------------------------------------

/// `notifications.branding` (`emailBrandingOverview`).
pub async fn notifications_branding(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let saved = super::kit_writes_content3::saved_branding(ctx).await?;
    let theme = super::kit_writes_content3::theme_email_look(ctx).await?;
    Ok(V::obj().set("saved", saved).set("theme", theme).build())
}

// ---- Search & discovery writes ------------------------------------------------------------------

const SEARCH_MSG: &str = "Install the Search & discovery app first";
const MAX_PINNED_TERMS: i64 = 200;
const MAX_PINS_PER_TERM: usize = 10;
const MAX_BOOST_RULES: usize = 50;
const MAX_BOOST_VALUE: usize = 255;
const MAX_QUERY_LENGTH: usize = 100;
const MAX_PICKED: usize = 10;

async fn boost_rules(ctx: &Ctx<'_>) -> R<Vec<V>> {
    // rust-api-ok: the store's boost rules (at most MAX_BOOST_RULES)
    super::kit::rows(ctx, r#"select "field" as "field", "value" as "value", "action" as "action" from "search_boost" order by "search_boost"."created_at" asc, "search_boost"."id" asc"#, &[]).await
}

/// `listSearchPins`.
async fn pins(ctx: &Ctx<'_>) -> R<V> {
    // rust-api-ok: the store's pins (at most MAX_PINNED_TERMS × MAX_PINS_PER_TERM)
    let rows = query_c(
        ctx,
        r#"select "search_pin"."term", "product"."id", "product"."title", "product"."handle", "product"."status", "search_pin"."position" from "search_pin" inner join "product" on "product"."id" = "search_pin"."product_id" order by "search_pin"."term" asc, "search_pin"."position" asc"#,
        &[],
    )
    .await?;
    let mut groups: Vec<(String, Vec<V>)> = Vec::new();
    let mut last: Option<(String, i32)> = None;
    for r in &rows {
        let term: String = r.get(0);
        let pos: i32 = r.get(5);
        if last.as_ref() == Some(&(term.clone(), pos)) {
            return Err(hand_back("two pins at one position (order open)"));
        }
        last = Some((term.clone(), pos));
        let p = V::obj().set("id", super::cell(r, 1)).set("title", super::cell(r, 2)).set("handle", super::cell(r, 3)).set("status", super::cell(r, 4)).build();
        match groups.iter_mut().find(|(t, _)| *t == term) {
            Some((_, ps)) => ps.push(p),
            None => groups.push((term, vec![p])),
        }
    }
    // The ORDER BY term uses the database collation; JS groups in that same row order.
    if rows.iter().any(|r| !r.get::<_, String>(0).is_ascii()) {
        return Err(hand_back("non-ASCII pin term (collation order)"));
    }
    Ok(V::A(groups.into_iter().map(|(t, ps)| V::obj().set("term", t).set("products", V::A(ps)).build()).collect()))
}

/// `search.boosts.setRules` (`setSearchBoostRules`).
pub async fn search_set_rules(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_search_set_rules"), &i)?;
    super::kit::require_app(ctx, "search", SEARCH_MSG).await?;
    let mut seen: Vec<String> = vec![];
    let (mut fields, mut values, mut actions) = (vec![], vec![], vec![]);
    for r in p.get("rules").and_then(Value::as_array).cloned().unwrap_or_default() {
        let field = r.get("field").and_then(Value::as_str).unwrap_or("").to_string();
        let action = r.get("action").and_then(Value::as_str).unwrap_or("").to_string();
        if !["tag", "type", "vendor"].contains(&field.as_str()) || !["boost", "bury"].contains(&action.as_str()) {
            continue;
        }
        let raw = r.get("value").and_then(Value::as_str).unwrap_or("");
        let units: Vec<u16> = super::mo_values::js_trim(raw).encode_utf16().take(MAX_BOOST_VALUE).collect();
        let value = String::from_utf16_lossy(&units);
        let key = format!("{field}:{value}");
        if value.is_empty() || seen.contains(&key) {
            continue;
        }
        seen.push(key);
        fields.push(field);
        values.push(value);
        actions.push(action);
    }
    fields.truncate(MAX_BOOST_RULES);
    values.truncate(MAX_BOOST_RULES);
    actions.truncate(MAX_BOOST_RULES);
    exec_c(ctx, r#"delete from "search_boost""#, &[]).await?;
    if !fields.is_empty() {
        // Same `created_at` in TS (one statement, defaultNow); its ids run in order. A microsecond
        // apart here keeps the listing in the order given.
        exec_c(
            ctx,
            &format!( // rust-api-ok: fixed SQL fragment (NEW_ID_SQL); values are $n
                r#"insert into "search_boost" ("id", "store_id", "field", "value", "action", "created_at")
                   select {NEW_ID_SQL}, $1, t.f, t.v, t.a, now() + (t.n - 1) * interval '1 microsecond'
                   from unnest($2::text[], $3::text[], $4::text[]) with ordinality as t(f, v, a, n) order by t.n"#
            ),
            &[&ctx.scope.member.store_id, &fields, &values, &actions],
        )
        .await?;
    }
    let out = V::A(boost_rules(ctx).await?);
    record_change(ctx, "search.boosts.setRules", &i, &out).await;
    Ok(out)
}

/// `normaliseSearchQuery` (NFKC included); a cut through an emoji hands back.
fn normalise_query(raw: &str) -> R<String> {
    if !raw.is_ascii() {
        return super::agent_search::normalise_search_query(raw).ok_or_else(|| hand_back("search term cut through an emoji (JS keeps half of it)"));
    }
    let lower: String = raw.to_ascii_lowercase().chars().map(|c| if c.is_ascii_control() { ' ' } else { c }).collect();
    let mut squashed = String::new();
    let mut ws = false;
    for c in lower.chars() {
        // JS `\s` in ASCII: space, \t \n \v \f \r (controls are spaces by now).
        if c == ' ' {
            if !ws {
                squashed.push(' ');
            }
            ws = true;
        } else {
            squashed.push(c);
            ws = false;
        }
    }
    let edge = |c: char| c == ' ' || "\"'`.,!?;:()[]{}".contains(c);
    let cut = squashed.trim_start_matches(edge).trim_end_matches(edge);
    let sliced: String = cut.chars().take(MAX_QUERY_LENGTH).collect();
    Ok(sliced.trim_matches(' ').to_string())
}

/// Known product ids among `wanted`.
async fn known_products(ctx: &Ctx<'_>, wanted: &[uuid::Uuid]) -> R<Vec<uuid::Uuid>> {
    if wanted.is_empty() {
        return Ok(vec![]);
    }
    // rust-api-ok: at most MAX_PINS_PER_TERM / MAX_PICKED ids
    let rows = query_c(ctx, r#"select "id" from "product" where "product"."id" = any($1)"#, &[&wanted]).await?;
    Ok(rows.iter().map(|r| r.get::<_, uuid::Uuid>(0)).collect())
}

fn ids_of(v: Option<&Value>) -> R<Vec<uuid::Uuid>> {
    let mut out: Vec<uuid::Uuid> = vec![];
    for s in strs(v) {
        let u = uuid::Uuid::parse_str(&s).map_err(|_| hand_back("product id"))?;
        // `new Set(ids)` compares the strings as sent: a different spelling of one id stays twice.
        if s != u.to_string() {
            return Err(hand_back("product id not in lower-case form"));
        }
        if !out.contains(&u) {
            out.push(u);
        }
    }
    Ok(out)
}

/// `search.boosts.setPins` (`setSearchPins`).
pub async fn search_set_pins(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_search_set_pins"), &i)?;
    super::kit::require_app(ctx, "search", SEARCH_MSG).await?;
    let term = normalise_query(p.get("term").and_then(Value::as_str).unwrap_or(""))?;
    if !term.is_empty() {
        let mut wanted = ids_of(p.get("productIds"))?;
        wanted.truncate(MAX_PINS_PER_TERM);
        let known = known_products(ctx, &wanted).await?;
        let ids: Vec<uuid::Uuid> = wanted.into_iter().filter(|w| known.contains(w)).collect();
        if !ids.is_empty() {
            let c = query_opt_c(ctx, r#"select count(distinct term)::int8, bool_or(term = $1) from search_pin"#, &[&term]).await?;
            let (n, has) = c.map(|r| (r.get::<_, Option<i64>>(0).unwrap_or(0), r.get::<_, Option<bool>>(1).unwrap_or(false))).unwrap_or((0, false));
            if !has && n >= MAX_PINNED_TERMS {
                return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("Up to {MAX_PINNED_TERMS} searches can have pinned products"))));
            }
        }
        exec_c(ctx, r#"delete from "search_pin" where "search_pin"."term" = $1"#, &[&term]).await?;
        if !ids.is_empty() {
            exec_c(
                ctx,
                &format!( // rust-api-ok: fixed SQL fragment (NEW_ID_SQL); values are $n
                    r#"insert into "search_pin" ("id", "store_id", "term", "product_id", "position")
                       select {NEW_ID_SQL}, $1, $2, t.p, (t.n - 1)::int from unnest($3::uuid[]) with ordinality as t(p, n) order by t.n"#
                ),
                &[&ctx.scope.member.store_id, &term, &ids],
            )
            .await?;
        }
    }
    let out = pins(ctx).await?;
    record_change(ctx, "search.boosts.setPins", &i, &out).await;
    Ok(out)
}

/// `getProductRecommendations`.
async fn picks(ctx: &Ctx<'_>, product: &uuid::Uuid) -> R<V> {
    // rust-api-ok: one product's picks (MAX_PICKED_RECOMMENDATIONS per row)
    let rows = query_c(
        ctx,
        r#"select r."intent", p."id"::text, p."title", p."handle", p."status"::text, r."position" from "product_recommendation" r inner join "product" p on p."id" = r."recommended_id" where r."product_id" = $1 order by r."position" asc"#,
        &[product],
    )
    .await?;
    let (mut related, mut complementary) = (Vec::new(), Vec::new());
    let mut seen: Vec<(String, i32)> = vec![];
    for r in &rows {
        let key = (r.get::<_, String>(0), r.get::<_, i32>(5));
        if seen.contains(&key) {
            return Err(hand_back("two picks at one position (order open)"));
        }
        seen.push(key);
        let v = V::obj().set("id", super::cell(r, 1)).set("title", super::cell(r, 2)).set("handle", super::cell(r, 3)).set("status", super::cell(r, 4)).build();
        match r.get::<_, String>(0).as_str() {
            "related" => related.push(v),
            "complementary" => complementary.push(v),
            _ => return Err(hand_back("unknown recommendation intent")),
        }
    }
    Ok(V::obj().set("related", V::A(related)).set("complementary", V::A(complementary)).build())
}

/// `search.recommendations.set` (`setProductRecommendations`).
pub async fn search_reco_set(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_search_reco_set"), &i)?;
    super::kit::require_app(ctx, "search", SEARCH_MSG).await?;
    let pid_s = p.get("productId").and_then(Value::as_str).unwrap_or("");
    let product = uuid::Uuid::parse_str(pid_s).map_err(|_| hand_back("product id"))?;
    if pid_s != product.to_string() {
        return Err(hand_back("product id not in lower-case form"));
    }
    let intent = p.get("intent").and_then(Value::as_str).unwrap_or("").to_string();
    let wanted: Vec<uuid::Uuid> = ids_of(p.get("productIds"))?.into_iter().filter(|x| *x != product).collect();
    let known = known_products(ctx, &wanted).await?;
    let mut ids: Vec<uuid::Uuid> = wanted.into_iter().filter(|w| known.contains(w)).collect();
    ids.truncate(MAX_PICKED);
    if !ids.is_empty() && known_products(ctx, &[product]).await?.is_empty() {
        return Err(hand_back("picks for a product not in the store (TS fails on the foreign key)"));
    }
    exec_c(ctx, r#"delete from "product_recommendation" where ("product_recommendation"."product_id" = $1 and "product_recommendation"."intent" = $2)"#, &[&product, &intent]).await?;
    if !ids.is_empty() {
        exec_c(
            ctx,
            &format!( // rust-api-ok: fixed SQL fragment (NEW_ID_SQL); values are $n
                r#"insert into "product_recommendation" ("id", "store_id", "product_id", "recommended_id", "intent", "position")
                   select {NEW_ID_SQL}, $1, $2, t.r, $3, (t.n - 1)::int from unnest($4::uuid[]) with ordinality as t(r, n) order by t.n"#
            ),
            &[&ctx.scope.member.store_id, &product, &intent, &ids],
        )
        .await?;
    }
    let out = picks(ctx, &product).await?;
    record_change(ctx, "search.recommendations.set", &i, &out).await;
    Ok(out)
}

/// `search.filters.set` (`setFilterConfig`).
pub async fn search_filters_set(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_search_filters_set"), &i)?;
    super::kit::require_app(ctx, "search", SEARCH_MSG).await?;
    let out = match p.get("config") {
        None | Some(Value::Null) => {
            exec_c(ctx, r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) - 'storefrontFilters' where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
            V::Null
        }
        Some(c) => {
            let clean = super::kit_batch13::dedupe_groups(c)?;
            exec_c(
                ctx,
                r#"update "store" set "preferences" = jsonb_set(coalesce("store"."preferences", '{}'::jsonb), '{storefrontFilters}', $1::jsonb, true) where "store"."id" = $2"#,
                &[&clean, &ctx.scope.member.store_id],
            )
            .await?;
            V::J(clean)
        }
    };
    record_change(ctx, "search.filters.set", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_terms_like_ts() {
        assert_eq!(normalise_query("  Wireless   KEYBOARD? ").ok(), Some("wireless keyboard".to_string()));
        assert_eq!(normalise_query("\"'mouse'\"").ok(), Some("mouse".to_string()));
        assert_eq!(normalise_query("a\tb").ok(), Some("a b".to_string()));
        assert_eq!(normalise_query("Café ").ok(), Some("café".to_string()));
        assert_eq!(normalise_query("ｗｉｒｅｌｅｓｓ").ok(), Some("wireless".to_string()));
    }
}
