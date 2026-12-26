//! Agentic sales → "Test a query" (`salesChannels.testQuery`; unswept): the products an AI agent
//! gets for a shopper's search, exactly as the storefront's agent endpoint shows them.
//! - `searchAgentProducts` (core/src/sales-channels/agent-store.ts): `suggestProducts`
//!   (core/src/catalog/browse.ts) for twice the limit, then `buildChannelCatalog`
//!   (sales-channels/catalog.ts) limited to those handles and Agentic sales → Controls, grouped
//!   per product by `groupAgentProducts`.
//! - The built-in SQL search (search-text.ts, search-words.ts, search-sql.ts, discovery boosts) is
//!   copied from apps/storefront-rs/src/pages/data/listing.rs with three changes made to match
//!   TS exactly: the synonym schema's 20-words-per-group limit, the pin term spelled by
//!   `normaliseSearchQuery` (EDGE_PUNCTUATION, 100 characters), and `found` counted as the
//!   handles a plan returned (`suggestProducts`, not the listing total).
//! - The admin process registers no product search engine (only the storefront does,
//!   apps/storefront/src/lib/search-engine-register.ts), so `engineProductIds` is always null
//!   here and the SQL search always runs, Meilisearch or not.
//!
//! A name starting with `test` is not a change (`isRecordedChange`): no activity row.
//! Hands back: input zod refuses (non-string, under 2 or over 200 characters after trim), a
//! search with a NUL or a character JS and Rust split differently (U+FEFF, U+0085), a pin term
//! whose 100-character cut would split an emoji (TS would keep a lone surrogate), a handle
//! `new URL` would percent-encode, a slice that would cut an emoji in half (TS would answer a
//! lone surrogate), odd stored pre-order overrides, `STOREFRONT_URL` TS would refuse.
use super::ai_client::{is_js_ws, js_trim, u16len, u16slice};
use super::{query_c, query_opt_c, In, Spec, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;
use uuid::Uuid;

pub const ROUTES: &[(&str, Spec)] = &[("salesChannels.testQuery", Spec { required: Some("online_store.read"), any: &[], write: false })];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "salesChannels.testQuery" => test_query(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `SEARCH_MAX` (packages/api/src/procedures/limits.ts).
const SEARCH_MAX: usize = 200;
const AGENT_SEARCH_MAX: i64 = 10;
const SHORT_DESCRIPTION: usize = 400;
const DESCRIPTION_MAX: usize = 5000;

async fn test_query(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    let Some(obj) = raw.as_object() else { return Err(back("input: not an object (TS gives the Zod error)")) };
    let Some(Value::String(q)) = obj.get("query") else { return Err(back("input: query (TS gives the Zod error)")) };
    let query = js_trim(q).to_string();
    let n = u16len(&query);
    if !(2..=SEARCH_MAX).contains(&n) {
        return Err(back("input: query length (TS gives the Zod error)"));
    }
    let origin = super::drafts::storefront_origin(ctx).await?;
    let products = search_agent_products(ctx, &query, 5, &origin).await?;
    Ok(V::J(Value::Array(products)))
}

/// `searchAgentProducts`.
pub(super) async fn search_agent_products(ctx: &Ctx<'_>, query: &str, limit: i64, origin: &str) -> R<Vec<Value>> {
    let limit = limit.clamp(1, AGENT_SEARCH_MAX);
    let handles = suggest_products(ctx, query, limit * 2).await?;
    if handles.is_empty() {
        return Ok(vec![]);
    }
    let settings = super::meta_channels::load_settings(ctx).await?;
    let agents = settings.get("agents").cloned().unwrap_or(Value::Null);
    let items = channel_catalog(ctx, origin, &agents, &handles).await?;
    let mut out = group_agent_products(&items, &handles)?;
    out.truncate(limit as usize);
    Ok(out)
}

// ---- suggestProducts (browse.ts) ----------------------------------------------------------------

/// JS `\s` splits for `split(/\s+/)`; Rust's `split_whitespace` differs on U+FEFF and U+0085.
fn odd_space(s: &str) -> bool {
    s.chars().any(|c| c == '\u{feff}' || c == '\u{85}' || c == '\u{1c}' || c == '\u{1d}' || c == '\u{1e}' || c == '\u{1f}')
}

/// `suggestProducts(tx, query, limit, storeId)` with `unavailable` = show and no engine.
async fn suggest_products(ctx: &Ctx<'_>, query: &str, limit: i64) -> R<Vec<String>> {
    if query.contains('\0') || odd_space(query) {
        return Err(back("search text with a NUL or a space JS splits differently"));
    }
    let q = u16slice(js_trim(query), 100).ok_or_else(|| back("search cut through an emoji"))?;
    if u16len(&q) < 2 {
        return Ok(vec![]);
    }
    // The search SQL quotes text as '...' literals (as storefront-rs does): only safe while
    // backslashes are plain characters there.
    let scs: String = ctx.tx.query_one("select current_setting('standard_conforming_strings')", &[]).await.map_err(super::db_err)?.get(0);
    if scs != "on" {
        return Err(back("standard_conforming_strings is off"));
    }
    let boost = if js_trim(&q).is_empty() { (String::from("null::int"), None, None) } else { boosts(ctx, &q).await? };
    // `searchWordsFor`
    let terms = search_terms(&q);
    if terms.is_empty() {
        return Ok(vec![]);
    }
    let syn = synonyms(ctx).await?;
    let vocab = vocabulary(ctx).await?;
    // `bestPlan`, `found` = handles returned.
    let mut plan = plan_search(&terms, &vocab, &syn, false);
    let mut result = run(ctx, search_clauses(&plan), &boost, limit).await?;
    if result.is_empty() {
        let fixed = plan_search(&terms, &vocab, &syn, true);
        if fixed.corrected.is_some() {
            let again = run(ctx, search_clauses(&fixed), &boost, limit).await?;
            if !again.is_empty() {
                plan = fixed;
                result = again;
            }
        }
    }
    if result.len() < 5 && plan.terms.len() > 1 {
        let mut any = plan.clone();
        any.any = true;
        let relaxed = run(ctx, search_clauses(&any), &boost, limit).await?;
        if relaxed.len() > result.len() {
            return Ok(relaxed);
        }
    }
    Ok(result)
}

/// `soldInRequestCatalog(p.id)`: the admin sets no `app.catalog_id`, kept as TS writes it.
const SOLD: &str = "(nullif(current_setting('app.catalog_id', true), '') is null or p.id in ( \
    select cp.product_id from catalog_product cp where cp.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid \
    union \
    select col.product_id from catalog_collection cc \
      join collection_product col on col.collection_id = cc.collection_id \
     where cc.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid))";

const SELLABLE: &str = "(b.in_stock or b.preorder_enabled)";

type Boost = (String, Option<String>, Option<String>);

/// `with b as (baseQuery) select b.handle from b order by orderBy('relevance') limit N`.
async fn run(ctx: &Ctx<'_>, search: Option<(String, String)>, boost: &Boost, limit: i64) -> R<Vec<String>> {
    let (matched, relevance, pin) = match &search {
        Some((m, r)) => {
            let matched = match &boost.1 {
                Some(pinned) => format!("and ({m} or {pinned})"),
                None => format!("and {m}"),
            };
            let relevance = match &boost.2 {
                Some(adj) => format!("({r}) + {adj}"),
                None => r.clone(),
            };
            (matched, relevance, boost.0.clone())
        }
        None => (String::new(), "0".into(), "null::int".into()),
    };
    let sql = format!(
        "with b as (select p.id, p.handle, p.title, p.created_at, p.product_type, p.vendor, p.tags, p.is_gift_card, \
         0 as position, {relevance} as relevance, {pin} as pin, \
         (select min(v.price_paise) from variant v where v.product_id = p.id and v.archived_at is null and v.hidden_on_store = false) as min_price, \
         (select max(v.price_paise) from variant v where v.product_id = p.id and v.archived_at is null and v.hidden_on_store = false) as max_price, \
         exists (select 1 from variant v left join inventory_level il on il.variant_id = v.id and il.fulfils_online \
           where v.product_id = p.id and v.archived_at is null and v.hidden_on_store = false \
           and (not v.track_inventory or coalesce(il.on_hand, 0) - coalesce(il.reserved, 0) > 0)) as in_stock, \
         p.preorder_enabled \
         from product p where p.status = 'active' and not p.is_system_test and {SOLD} {matched}) \
         select b.handle from b order by b.pin nulls last, b.relevance, {SELLABLE} desc, b.created_at desc, b.title, b.id limit {limit}"
    );
    let rows = ctx.tx.query(sql.as_str(), &[]).await.map_err(super::db_err)?;
    Ok(rows.iter().map(|r| r.get::<_, String>(0)).collect())
}

// ---- search-text.ts / search-words.ts / search-sql.ts (copied from storefront-rs listing.rs) ----

#[derive(Clone, Debug)]
struct Plan {
    terms: Vec<String>,
    groups: Vec<Vec<String>>,
    splits: Vec<Vec<String>>,
    any: bool,
    corrected: Option<String>,
}

/// `searchTerms`.
fn search_terms(query: &str) -> Vec<String> {
    let q = u16slice(js_trim(query), 100).unwrap_or_default().to_lowercase();
    let mut out: Vec<String> = vec![];
    for w in q.split(is_js_ws).filter(|w| !w.is_empty()) {
        if !out.iter().any(|x| x == w) {
            out.push(w.to_string());
        }
    }
    out.truncate(8);
    out
}

fn max_edits(len: usize) -> usize {
    if len < 4 {
        0
    } else if len >= 8 {
        2
    } else {
        1
    }
}

fn edit_distance(a: &[u16], b: &[u16], max: usize) -> usize {
    if a.len().abs_diff(b.len()) > max {
        return max + 1;
    }
    if a == b {
        return 0;
    }
    let mut prev2: Vec<usize> = vec![];
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut row = vec![i];
        let mut row_min = i;
        for j in 1..=b.len() {
            let cost = if a[i - 1] == b[j - 1] { 0 } else { 1 };
            let mut d = (prev[j] + 1).min(row[j - 1] + 1).min(prev[j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                d = d.min(prev2.get(j - 2).copied().unwrap_or(0) + 1);
            }
            row.push(d);
            row_min = row_min.min(d);
        }
        if row_min > max {
            return max + 1;
        }
        prev2 = prev;
        prev = row;
    }
    prev[b.len()].min(max + 1)
}

fn correct_term(term: &str, vocab: &[(String, i64)]) -> Option<String> {
    let t: Vec<u16> = term.encode_utf16().collect();
    let allowed = max_edits(t.len());
    if allowed == 0 || term.chars().any(|c| c.is_ascii_digit()) {
        return None;
    }
    if vocab.iter().any(|(w, _)| w.contains(term)) {
        return None;
    }
    let mut best: Option<&(String, i64)> = None;
    let mut best_d = allowed + 1;
    for v in vocab {
        let w: Vec<u16> = v.0.encode_utf16().collect();
        if w.len() < 4 {
            continue;
        }
        let d = edit_distance(&t, &w, allowed);
        if d < best_d || (d == best_d && best.is_some_and(|b| v.1 > b.1)) {
            best = Some(v);
            best_d = d;
        }
    }
    best.filter(|_| best_d <= allowed).map(|b| b.0.clone())
}

fn split_term(term: &str, vocab: &[(String, i64)]) -> Vec<String> {
    let u: Vec<u16> = term.encode_utf16().collect();
    if u.len() < 6 || term.chars().any(|c| c.is_ascii_digit() || is_js_ws(c)) {
        return vec![];
    }
    let counts: HashMap<&str, i64> = vocab.iter().map(|(w, n)| (w.as_str(), *n)).collect();
    let mut found: Vec<(String, i64)> = vec![];
    for i in 3..=u.len() - 3 {
        let l = String::from_utf16_lossy(&u[..i]);
        let r = String::from_utf16_lossy(&u[i..]);
        if let (Some(a), Some(b)) = (counts.get(l.as_str()), counts.get(r.as_str())) {
            if *a != 0 && *b != 0 {
                found.push((format!("{l} {r}"), (*a).min(*b)));
            }
        }
    }
    found.sort_by(|a, b| b.1.cmp(&a.1));
    found.into_iter().take(2).map(|f| f.0).collect()
}

fn synonyms_of(term: &str, groups: &[Vec<String>]) -> Vec<String> {
    let mut all = vec![term.to_string()];
    for g in groups {
        if g.iter().any(|w| w == term) {
            for w in g {
                if !all.contains(w) {
                    all.push(w.clone());
                }
            }
        }
    }
    all
}

fn plan_search(terms: &[String], vocab: &[(String, i64)], syn: &[Vec<String>], correct: bool) -> Plan {
    let mut changed = false;
    let fixed: Vec<String> = terms
        .iter()
        .map(|t| {
            if !correct || synonyms_of(t, syn).len() > 1 {
                return t.clone();
            }
            match correct_term(t, vocab) {
                Some(c) if c != *t => {
                    changed = true;
                    c
                }
                _ => t.clone(),
            }
        })
        .collect();
    Plan {
        groups: fixed.iter().map(|t| synonyms_of(t, syn)).collect(),
        splits: fixed.iter().map(|t| split_term(t, vocab)).collect(),
        corrected: changed.then(|| fixed.join(" ")),
        terms: fixed,
        any: false,
    }
}

/// `searchVocabulary`: kept a minute per store (the admin sets no catalog), at most 500 kept.
async fn vocabulary(ctx: &Ctx<'_>) -> R<std::sync::Arc<Vec<(String, i64)>>> {
    use std::sync::{Arc, Mutex, OnceLock};
    use std::time::{Duration, Instant};
    type Kept = Mutex<Vec<(String, Instant, Arc<Vec<(String, i64)>>)>>;
    static KEPT: OnceLock<Kept> = OnceLock::new();
    let kept = KEPT.get_or_init(Kept::default);
    let catalog: Option<String> = ctx
        .tx
        .query_one("select nullif(current_setting('app.catalog_id', true), '')", &[])
        .await
        .map_err(super::db_err)?
        .get(0);
    let key = format!("{}|{}", ctx.scope.member.store_id, catalog.unwrap_or_default());
    let hit: Option<Arc<Vec<(String, i64)>>> = {
        let list = kept.lock().unwrap();
        list.iter().find(|(k, at, _)| *k == key && at.elapsed() < Duration::from_secs(60)).map(|(_, _, w)| w.clone())
    };
    if let Some(words) = hit {
        return Ok(words);
    }
    let sql = format!(
        "select w as word, count(distinct src.id)::int8 as count from ( \
           select p.id, lower(concat_ws(' ', p.title, p.vendor, p.product_type, array_to_string(p.tags, ' '))) as txt \
           from product p where p.status = 'active' and not p.is_system_test and {SOLD} \
           union all \
           select po.product_id, lower(pov.value) from product_option po \
           join product_option_value pov on pov.option_id = po.id \
           join product p on p.id = po.product_id and p.status = 'active' and not p.is_system_test and {SOLD} \
         ) src, lateral regexp_split_to_table(src.txt, '[^[:alnum:]]+') w where length(w) >= 3 group by w"
    );
    let rows = ctx.tx.query(sql.as_str(), &[]).await.map_err(super::db_err)?;
    let words = Arc::new(rows.iter().map(|r| (r.get::<_, String>(0), r.get::<_, i64>(1))).collect::<Vec<_>>());
    {
        let mut list = kept.lock().unwrap();
        list.retain(|(k, _, _)| *k != key);
        if list.len() >= 500 {
            list.remove(0);
        }
        list.push((key, Instant::now(), words.clone()));
    }
    Ok(words)
}

/// `getSearchSynonyms`: `SynonymGroupsSchema` (200 groups, 20 words, 1..60 after trim), cleaned.
async fn synonyms(ctx: &Ctx<'_>) -> R<Vec<Vec<String>>> {
    let row = query_opt_c(ctx, "select preferences -> 'searchSynonyms' from store where id = $1", &[&ctx.scope.member.store_id]).await?;
    let raw: Option<Value> = row.and_then(|r| r.get(0));
    let groups = match raw {
        None | Some(Value::Null) => return Ok(vec![]),
        Some(Value::Array(g)) => g,
        Some(_) => return Ok(vec![]),
    };
    if groups.len() > 200 {
        return Ok(vec![]);
    }
    let mut out = vec![];
    for g in groups {
        let Value::Array(words) = g else { return Ok(vec![]) };
        if words.len() > 20 {
            return Ok(vec![]);
        }
        let mut clean: Vec<String> = vec![];
        for w in words {
            let Value::String(s) = w else { return Ok(vec![]) };
            let t = js_trim(&s);
            if t.is_empty() || u16len(t) > 60 {
                return Ok(vec![]);
            }
            let n = t.to_lowercase().split(is_js_ws).filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" ");
            if !n.is_empty() && !clean.contains(&n) {
                clean.push(n);
            }
        }
        if clean.len() >= 2 {
            out.push(clean);
        }
    }
    Ok(out)
}

fn lit(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

fn escape_like(q: &str) -> String {
    q.chars().fold(String::new(), |mut o, c| {
        if matches!(c, '\\' | '%' | '_') {
            o.push('\\');
        }
        o.push(c);
        o
    })
}

const DESCRIPTION_TEXT: &str = "case jsonb_typeof(p.description) when 'string' then p.description #>> '{}' \
  when 'object' then jsonb_path_query_array(p.description, 'lax $.**.text')::text end";

fn field_match(pt: &str) -> String {
    let p = lit(pt);
    format!(
        "(p.title ilike {p} or p.vendor ilike {p} or p.product_type ilike {p} or p.handle ilike {p} \
         or exists (select 1 from unnest(p.tags) t where t ilike {p}) \
         or exists (select 1 from variant sv where sv.product_id = p.id and sv.archived_at is null and sv.hidden_on_store = false and sv.sku ilike {p}) \
         or exists (select 1 from product_option spo join product_option_value spov on spov.option_id = spo.id \
           where spo.product_id = p.id and spov.value ilike {p}))"
    )
}

fn title_match(pt: &str) -> String {
    format!("p.title ilike {}", lit(pt))
}

fn anywhere(pt: &str) -> String {
    format!("({} or {DESCRIPTION_TEXT} ilike {})", field_match(pt), lit(pt))
}

fn contains(w: &str) -> String {
    format!("%{}%", escape_like(w))
}

fn every(parts: Vec<String>) -> String {
    format!("({})", parts.join(" and "))
}

fn term_match(plan: &Plan, i: usize, m: fn(&str) -> String, sm: fn(&str) -> String) -> String {
    let mut parts: Vec<String> = plan.groups.get(i).map(|g| g.iter().map(|w| m(&contains(w))).collect()).unwrap_or_default();
    for phrase in plan.splits.get(i).map(|s| s.as_slice()).unwrap_or(&[]) {
        parts.push(every(phrase.split(' ').map(|w| sm(&contains(w))).collect()));
    }
    format!("({})", parts.join(" or "))
}

fn all_terms(plan: &Plan, m: fn(&str) -> String, sm: fn(&str) -> String) -> String {
    every((0..plan.terms.len()).map(|i| term_match(plan, i, m, sm)).collect())
}

fn regex_literal(t: &str) -> String {
    t.chars().fold(String::new(), |mut o, c| {
        if ".*+?^${}()|[]\\".contains(c) {
            o.push('\\');
        }
        o.push(c);
        o
    })
}

/// `searchClauses`: (match, relevance).
fn search_clauses(plan: &Plan) -> Option<(String, String)> {
    if plan.terms.is_empty() {
        return None;
    }
    let query = plan.terms.join(" ");
    let phrase = escape_like(&query);
    let all = all_terms(plan, anywhere, field_match);
    let tier = format!(
        "case when p.title ilike {} then 0 when p.title ~* {} then 1 when p.title ilike {} then 2 when {} then 3 when {} then 4 else 5 end",
        lit(&format!("{phrase}%")),
        lit(&format!("\\m{}", regex_literal(&query))),
        lit(&format!("%{phrase}%")),
        all_terms(plan, title_match, title_match),
        all_terms(plan, field_match, field_match),
    );
    if !plan.any {
        return Some((all, tier));
    }
    let each: Vec<String> = (0..plan.terms.len()).map(|i| term_match(plan, i, field_match, field_match)).collect();
    let missing = each.iter().map(|m| format!("(case when {m} then 0 else 1 end)")).collect::<Vec<_>>().join(" + ");
    Some((format!("({all} or {})", each.join(" or ")), format!("case when {all} then {tier} else 5 + {missing} end")))
}

/// `EDGE_PUNCTUATION` of discovery/query.ts, besides `\s`.
fn edge(c: char) -> bool {
    is_js_ws(c) || "\"'`\u{201c}\u{201d}\u{2018}\u{2019}.,!?;:()[]{}".contains(c)
}

/// `normaliseSearchQuery` (core discovery/query.ts): NFKC, lower case, control characters
/// (`\p{Cc}`) made spaces, runs of `\s` made one space, edge quotes and punctuation trimmed, cut
/// to 100 UTF-16 units, trimmed. None when the cut would split an emoji (JS keeps half of it).
pub(super) fn normalise_search_query(raw: &str) -> Option<String> {
    use unicode_normalization::UnicodeNormalization;
    let nfkc: String = raw.nfkc().collect();
    let lower = nfkc.to_lowercase();
    let no_cc: String = lower.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let mut one = String::new();
    let mut in_ws = false;
    for c in no_cc.chars() {
        if is_js_ws(c) {
            if !in_ws {
                one.push(' ');
            }
            in_ws = true;
        } else {
            one.push(c);
            in_ws = false;
        }
    }
    let cut = one.trim_matches(edge);
    let sliced = u16slice(cut, 100)?;
    Some(js_trim(&sliced).to_string())
}

/// `normaliseSearchQuery` for an ASCII search (NFKC changes nothing there).
#[cfg(test)]
fn normalise_ascii(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    let no_cc: String = lower.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let mut one = String::new();
    let mut in_ws = false;
    for c in no_cc.chars() {
        if is_js_ws(c) {
            if !in_ws {
                one.push(' ');
            }
            in_ws = true;
        } else {
            one.push(c);
            in_ws = false;
        }
    }
    let cut = one.trim_matches(edge);
    let sliced: String = cut.chars().take(100).collect();
    js_trim(&sliced).to_string()
}

/// `searchBoostsFor` + `compileBoosts` + `boostClauses`: (pin, pinned, adjust).
async fn boosts(ctx: &Ctx<'_>, query: &str) -> R<Boost> {
    let term = match normalise_search_query(query) {
        Some(t) => t,
        None => {
            // TS looks up a term ending in half an emoji: no pin can match it, unless TS stored one.
            let any = query_opt_c(ctx, "select 1 from search_pin limit 1", &[]).await?;
            if any.is_some() {
                return Err(back("search pin term cut through an emoji"));
            }
            String::new()
        }
    };
    let rows = query_c(
        ctx,
        "select 'rule' as row_kind, field, value, action, null::uuid as product_id, 0 as position from search_boost \
         union all select 'pin', null, null, null, sp.product_id, sp.position from search_pin sp where sp.term = $1 \
         order by row_kind, position",
        &[&term],
    )
    .await?;
    let mut pins: Vec<Uuid> = vec![];
    let mut boost: [Vec<String>; 3] = Default::default();
    let mut bury: [Vec<String>; 3] = Default::default();
    let idx = |f: &str| match f {
        "tag" => Some(0),
        "type" => Some(1),
        "vendor" => Some(2),
        _ => None,
    };
    for r in &rows {
        let kind: String = r.get(0);
        if kind == "pin" {
            if let Some(id) = r.get::<_, Option<Uuid>>(4) {
                if !pins.contains(&id) {
                    pins.push(id);
                }
            }
        } else {
            let field: Option<String> = r.get(1);
            let value: Option<String> = r.get(2);
            let action: Option<String> = r.get(3);
            let value = js_trim(value.as_deref().unwrap_or("")).to_string();
            if value.is_empty() {
                continue;
            }
            let Some(i) = idx(field.as_deref().unwrap_or("")) else { return Err(back("search boost with an unknown field")) };
            let list = if action.as_deref() == Some("bury") { &mut bury[i] } else { &mut boost[i] };
            if !list.contains(&value) {
                list.push(value);
            }
        }
    }
    for i in 0..3 {
        let b = bury[i].clone();
        boost[i].retain(|v| !b.contains(v));
    }
    pins.truncate(10);
    if pins.is_empty() && boost.iter().all(|l| l.is_empty()) && bury.iter().all(|l| l.is_empty()) {
        return Ok(("null::int".into(), None, None));
    }
    if boost.iter().chain(bury.iter()).flatten().any(|v| v.contains('\0')) {
        return Err(back("search boost value with a NUL"));
    }
    let arr = |v: &[String]| format!("array[{}]::text[]", v.iter().map(|x| lit(x)).collect::<Vec<_>>().join(", "));
    let hit = |l: &[Vec<String>; 3]| {
        let mut parts = vec![];
        if !l[0].is_empty() {
            parts.push(format!("p.tags && {}", arr(&l[0])));
        }
        if !l[1].is_empty() {
            parts.push(format!("p.product_type = any({})", arr(&l[1])));
        }
        if !l[2].is_empty() {
            parts.push(format!("p.vendor = any({})", arr(&l[2])));
        }
        (!parts.is_empty()).then(|| format!("({})", parts.join(" or ")))
    };
    let pin_arr = (!pins.is_empty()).then(|| format!("array[{}]::uuid[]", pins.iter().map(|p| lit(&p.to_string())).collect::<Vec<_>>().join(", ")));
    let mut parts = vec![];
    if let Some(up) = hit(&boost) {
        parts.push(format!("(case when {up} then -2 else 0 end)"));
    }
    if let Some(down) = hit(&bury) {
        parts.push(format!("(case when {down} then 1000 else 0 end)"));
    }
    Ok((
        pin_arr.as_ref().map(|a| format!("array_position({a}, p.id)")).unwrap_or_else(|| "null::int".into()),
        pin_arr.map(|a| format!("p.id = any({a})")),
        (!parts.is_empty()).then(|| format!("({})", parts.join(" + "))),
    ))
}

// ---- buildChannelCatalog (sales-channels/catalog.ts), agents only --------------------------------

/// The fields of a `ChannelItem` `groupAgentProducts` reads.
pub(super) struct Item {
    id: String,
    group: String,
    title: String,
    description: String,
    link: String,
    image: Option<String>,
    price: i64,
    mrp: Option<i64>,
    out_of_stock: bool,
    brand: String,
    sku: Option<String>,
}

/// `absolute(url, origin)`.
fn absolute(url: &str, origin: &str) -> String {
    let l = url.to_ascii_lowercase();
    if l.starts_with("http://") || l.starts_with("https://") {
        url.to_string()
    } else {
        format!("{}/{}", origin.strip_suffix('/').unwrap_or(origin), url.strip_prefix('/').unwrap_or(url))
    }
}

/// `seoBodyText`.
fn seo_body_text(v: &Value) -> String {
    if let Value::String(s) = v {
        return s.clone();
    }
    fn visit(n: &Value, out: &mut String) {
        if !(n.is_object() || n.is_array()) {
            return;
        }
        if let Some(Value::String(t)) = n.get("text") {
            out.push_str(t);
        }
        if let Some(root) = n.get("root") {
            let truthy = match root {
                Value::Null => false,
                Value::Bool(b) => *b,
                Value::Number(x) => x.as_f64().is_some_and(|f| f != 0.0),
                Value::String(s) => !s.is_empty(),
                _ => true,
            };
            if truthy {
                visit(root, out);
            }
        }
        if let Some(Value::Array(ch)) = n.get("children") {
            for c in ch {
                visit(c, out);
            }
        }
        out.push(' ');
    }
    let mut out = String::new();
    visit(v, &mut out);
    let mut one = String::new();
    let mut in_ws = false;
    for c in out.chars() {
        if is_js_ws(c) {
            if !in_ws {
                one.push(' ');
            }
            in_ws = true;
        } else {
            one.push(c);
            in_ws = false;
        }
    }
    js_trim(&one).to_string()
}

fn slice(s: &str, n: usize) -> R<String> {
    u16slice(s, n).ok_or_else(|| back("text cut through an emoji (TS answers a lone surrogate)"))
}

/// `buildChannelCatalog(tx, storeId, { origin, agents, handles })`.
async fn channel_catalog(ctx: &Ctx<'_>, origin: &str, agents: &Value, handles: &[String]) -> R<Vec<Item>> {
    let sid = ctx.scope.member.store_id;
    let store_name: String = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&sid])
        .await?
        .map(|r| r.get::<_, String>(0))
        .unwrap_or_default();
    let hide_tagged = agents.get("hideTagged").and_then(Value::as_bool).unwrap_or(true);
    let hidden: Vec<String> = agents.get("hiddenTags").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let collections = agents.get("visibility").and_then(Value::as_str) == Some("collections");
    let coll_ids: Vec<Uuid> = agents
        .get("collectionIds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_str().and_then(|s| Uuid::parse_str(s).ok())).collect())
        .unwrap_or_default();
    if handles.is_empty() || (collections && coll_ids.is_empty()) {
        return Ok(vec![]);
    }
    let handles_v: Vec<String> = handles.to_vec();
    let use_tags = hide_tagged && !hidden.is_empty();
    let rows = query_c(
        ctx,
        r#"select "id", "handle", "title", "description", "seo_description", "vendor", "launch_at", "preorder_campaign_id",
             "preorder_enabled", "preorder_limit", "preorder_own"
           from "product"
           where "product"."status" = 'active' and "product"."is_system_test" = false and "product"."is_gift_card" = false
             and (not $1::bool or not ("product"."tags" && $2::text[]))
             and "product"."handle" = any($3::text[])
             and (not $4::bool or exists (select 1 from "collection_product" where "collection_product"."product_id" = "product"."id" and "collection_product"."collection_id" = any($5::uuid[])))
           order by "product"."title" asc limit 10000"#,
        &[&use_tags, &hidden, &handles_v, &collections, &coll_ids],
    )
    .await?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    struct P {
        id: Uuid,
        handle: String,
        title: String,
        description: Value,
        seo_description: Option<String>,
        vendor: Option<String>,
        launch_at: Option<DateTime<Utc>>,
        campaign: Option<Uuid>,
        enabled: bool,
        limit: Option<i32>,
        own_limit: bool,
    }
    let products: Vec<P> = rows
        .iter()
        .map(|r| P {
            id: r.get(0),
            handle: r.get(1),
            title: r.get(2),
            description: r.get::<_, Option<Value>>(3).unwrap_or(Value::Null),
            seo_description: r.get(4),
            vendor: r.get(5),
            launch_at: r.get(6),
            campaign: r.get(7),
            enabled: r.get(8),
            limit: r.get(9),
            own_limit: r.get::<_, Option<Vec<String>>>(10).unwrap_or_default().iter().any(|f| f == "limit"),
        })
        .collect();
    let ids: Vec<Uuid> = products.iter().map(|p| p.id).collect();
    let variants = query_c(
        ctx,
        r#"select "variant"."id", "variant"."product_id", "variant"."title", "variant"."price_paise", "variant"."mrp_paise", "variant"."barcode",
             "variant"."sku", "variant"."track_inventory", "variant"."preorder_override", "media"."url"
           from "variant" left join "media" on "media"."id" = "variant"."media_id"
           where ("variant"."product_id" = any($1::uuid[]) and "variant"."archived_at" is null and "variant"."hidden_on_store" = false)
           order by "variant"."position" asc"#,
        &[&ids],
    )
    .await?;
    let images = query_c(
        ctx,
        r#"select "product_media"."product_id", "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id"
           where "product_media"."product_id" = any($1::uuid[]) order by "product_media"."position" asc"#,
        &[&ids],
    )
    .await?;
    let vids: Vec<Uuid> = variants.iter().map(|r| r.get::<_, Uuid>(0)).collect();
    let stock = query_c(
        ctx,
        r#"select "variant_id", coalesce(sum("on_hand" - "reserved"), 0)::int from "inventory_level"
           where "inventory_level"."fulfils_online" = true and "inventory_level"."variant_id" = any($1::uuid[]) group by "inventory_level"."variant_id""#,
        &[&vids],
    )
    .await?;
    let mut images_of: HashMap<Uuid, Vec<String>> = HashMap::new();
    for r in &images {
        images_of.entry(r.get(0)).or_default().push(absolute(&r.get::<_, String>(1), origin));
    }
    let available: HashMap<Uuid, i32> = stock.iter().map(|r| (r.get(0), r.get(1))).collect();
    // `campaignsByIds`: (status, channels, limit) by id.
    let wanted: Vec<Uuid> = {
        let mut w: Vec<Uuid> = vec![];
        for p in &products {
            if let Some(c) = p.campaign {
                if !w.contains(&c) {
                    w.push(c);
                }
            }
        }
        w
    };
    let mut campaigns: HashMap<Uuid, (String, Vec<String>, Option<i32>)> = HashMap::new();
    if !wanted.is_empty() {
        for r in query_c(ctx, r#"select "id", "status", "channels", "limit" from "preorder_campaign" where "preorder_campaign"."id" = any($1::uuid[])"#, &[&wanted]).await? {
            campaigns.insert(r.get(0), (r.get(1), r.get::<_, Option<Vec<String>>>(2).unwrap_or_default(), r.get(3)));
        }
    }
    let now = Utc::now();
    let mut per_product: HashMap<Uuid, usize> = HashMap::new();
    for r in &variants {
        *per_product.entry(r.get(1)).or_default() += 1;
    }
    let base = origin.strip_suffix('/').unwrap_or(origin);
    let mut items = vec![];
    for v in &variants {
        let vid: Uuid = v.get(0);
        let pid: Uuid = v.get(1);
        let Some(p) = products.iter().find(|p| p.id == pid) else { continue };
        let Some(price) = v.get::<_, Option<i32>>(3).map(i64::from) else { continue };
        let vtitle: String = v.get(2);
        let mrp: Option<i64> = v.get::<_, Option<i32>>(4).map(i64::from);
        let sku: Option<String> = v.get(6);
        let track: bool = v.get(7);
        let override_: Option<Value> = v.get(8);
        let own_img: Option<String> = v.get::<_, Option<String>>(9).map(|u| absolute(&u, origin));
        let gallery = images_of.get(&pid).cloned().unwrap_or_default();
        let free = available.get(&vid).copied().unwrap_or(0) as i64;
        let qty = track.then(|| free.max(0));
        let single = per_product.get(&pid).copied().unwrap_or(0) == 1;
        let out_of_stock = match qty {
            None => false,
            Some(q) if q > 0 => false,
            _ => !preorder_open(p.campaign.and_then(|c| campaigns.get(&c)), p.launch_at, now, p.enabled, p.limit, p.own_limit, override_.as_ref(), free)?,
        };
        let body = {
            let b = seo_body_text(&p.description);
            if !b.is_empty() {
                b
            } else if let Some(s) = p.seo_description.as_ref().filter(|s| !s.is_empty()) {
                s.clone()
            } else {
                p.title.clone()
            }
        };
        let title = if single || vtitle == "Default" { p.title.clone() } else { format!("{} - {}", p.title, vtitle) };
        items.push(Item {
            id: vid.to_string(),
            group: pid.to_string(),
            title: slice(&title, 150)?,
            description: slice(&body, DESCRIPTION_MAX)?,
            link: format!("{base}/products/{}{}", p.handle, if single { String::new() } else { format!("?variant={vid}") }),
            image: own_img.or_else(|| gallery.first().cloned()),
            price,
            mrp: mrp.filter(|m| *m > price),
            out_of_stock,
            brand: {
                let v = p.vendor.as_deref().map(js_trim).unwrap_or("");
                if v.is_empty() { store_name.clone() } else { v.to_string() }
            },
            sku: sku.as_deref().map(js_trim).filter(|s| !s.is_empty()).map(String::from),
        });
    }
    Ok(items)
}

/// `preorderTerms(p, override, free) !== null` for the `ai_agents` channel (`campaignApplies`
/// with no market, `isLaunched`, `resolvePreorderSettings`'s `enabled` and `limit`).
#[allow(clippy::too_many_arguments)]
fn preorder_open(
    c: Option<&(String, Vec<String>, Option<i32>)>,
    launch_at: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
    product_enabled: bool,
    product_limit: Option<i32>,
    own_limit: bool,
    override_: Option<&Value>,
    free: i64,
) -> R<bool> {
    let active = c.is_some_and(|c| c.0 == "active");
    let open = active && c.is_some_and(|c| c.1.iter().any(|x| x == "ai_agents"));
    let launched = launch_at.is_none_or(|l| now >= l);
    if !launched || (active && !open) {
        return Ok(false);
    }
    let (mut enabled, mut limit) = if open {
        let c = c.expect("open implies a campaign");
        (true, if own_limit { product_limit } else { c.2 })
    } else {
        (product_enabled, product_limit)
    };
    match override_ {
        None | Some(Value::Null) => {}
        Some(Value::Object(o)) => {
            if o.get("enabled") == Some(&Value::Bool(false)) {
                enabled = false;
            }
            match o.get("limit") {
                None | Some(Value::Null) => {}
                Some(Value::Number(n)) => match n.as_i64() {
                    Some(x) if x >= i32::MIN as i64 && x <= i32::MAX as i64 => limit = Some(x as i32),
                    _ => return Err(back("pre-order override limit is not a whole number")),
                },
                Some(_) => return Err(back("pre-order override limit is not a number")),
            }
        }
        Some(_) => return Err(back("pre-order override is not an object")),
    }
    let committed = (-free).max(0);
    Ok(enabled && limit.is_none_or(|l| committed < l as i64))
}

// ---- groupAgentProducts -------------------------------------------------------------------------

/// `(paise / 100).toFixed(2)`.
fn rupees(paise: i64) -> String {
    let sign = if paise < 0 { "-" } else { "" };
    let a = paise.unsigned_abs();
    format!("{sign}{}.{:02}", a / 100, a % 100)
}

/// `new URL(link).pathname.split('/').at(-1)`, when `new URL` keeps the handle as it is.
fn handle_of(url: &str) -> R<String> {
    let path = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let last = path.rsplit('/').next().unwrap_or("");
    if !last.chars().all(|c| c.is_ascii_alphanumeric() || "-._~!$&'()*+,;=:@%".contains(c)) {
        return Err(back("handle new URL would percent-encode"));
    }
    Ok(last.to_string())
}

/// `groupAgentProducts(items, handles)` (short descriptions).
fn group_agent_products(items: &[Item], handles: &[String]) -> R<Vec<Value>> {
    let mut groups: Vec<(String, Vec<&Item>)> = vec![];
    for it in items {
        match groups.iter_mut().find(|g| g.0 == it.group) {
            Some(g) => g.1.push(it),
            None => groups.push((it.group.clone(), vec![it])),
        }
    }
    let mut products: Vec<(usize, Value)> = vec![];
    for (_, variants) in &groups {
        let first = variants[0];
        let url = first.link.split('?').next().unwrap_or("").to_string();
        let description = if u16len(&first.description) > SHORT_DESCRIPTION {
            format!("{}...", slice(&first.description, SHORT_DESCRIPTION)?.trim_end_matches(is_js_ws))
        } else {
            first.description.clone()
        };
        let one = variants.len() == 1;
        let title = if one { first.title.clone() } else { first.title.split(" - ").next().unwrap_or(&first.title).to_string() };
        let min = variants.iter().map(|v| v.price).min().unwrap_or(0);
        let max = variants.iter().map(|v| v.price).max().unwrap_or(0);
        let mut vs = vec![];
        for v in variants {
            let vt = if one {
                "Default".to_string()
            } else {
                let u: Vec<u16> = v.title.encode_utf16().collect();
                let at = v.title.find(" - ").map(|b| v.title[..b].encode_utf16().count() as i64).unwrap_or(-1);
                let from = (at + 3).max(0) as usize;
                let rest = if from >= u.len() { String::new() } else {
                    let piece = &u[from..];
                    String::from_utf16(piece).map_err(|_| back("variant title cut through an emoji"))?
                };
                if rest.is_empty() { v.title.clone() } else { rest }
            };
            vs.push(json!({
                "id": v.id,
                "title": vt,
                "price": rupees(v.price),
                "compareAtPrice": v.mrp.filter(|m| *m != 0).map(rupees),
                "available": !v.out_of_stock,
                "sku": v.sku,
            }));
        }
        let product = json!({
            "title": title,
            "url": url,
            "brand": first.brand,
            "description": description,
            "image": first.image,
            "priceRange": { "min": rupees(min), "max": rupees(max), "currency": "INR" },
            "available": variants.iter().any(|v| !v.out_of_stock),
            "variants": vs,
        });
        let h = handle_of(&url)?;
        let rank = handles.iter().position(|x| *x == h).unwrap_or(99);
        products.push((rank, product));
    }
    // Array.prototype.sort is stable.
    products.sort_by_key(|p| p.0);
    Ok(products.into_iter().map(|p| p.1).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rupees_like_to_fixed() {
        assert_eq!(rupees(0), "0.00");
        assert_eq!(rupees(199900), "1999.00");
        assert_eq!(rupees(5), "0.05");
    }

    #[test]
    fn normalise_like_ts() {
        assert_eq!(normalise_ascii("  Wireless   KEYBOARD? "), "wireless keyboard");
        assert_eq!(normalise_ascii("'mouse'"), "mouse");
        assert_eq!(normalise_search_query("  Wireless   KEYBOARD? ").as_deref(), Some("wireless keyboard"));
        // NFKC: full-width letters, the "ﬁ" ligature, a non-breaking space.
        assert_eq!(normalise_search_query("ＭＯＵＳＥ\u{a0}ﬁx").as_deref(), Some("mouse fix"));
        assert_eq!(normalise_search_query("“Café”").as_deref(), Some("café"));
        assert_eq!(normalise_search_query("Cafe\u{301}").as_deref(), Some("café"));
    }

    #[test]
    fn body_text() {
        let v = json!({"root": {"children": [{"children": [{"text": "Hi"}, {"text": "there"}]}]}});
        assert_eq!(seo_body_text(&v), "Hi there");
        assert_eq!(seo_body_text(&json!("  raw ")), "  raw ");
    }
}
