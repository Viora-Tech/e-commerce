//! Product route rules for a cart (`rules.ts`): `matchRules`, `rulePool`, `poolAllows`.
use super::routes::{js_trim, selector_matches, Route};
use super::{CartItem, RouteRule, Selector};

/// `ruleSpecificity`.
pub fn specificity(r: &RouteRule, product: Option<&str>) -> f64 {
    if r.target.kind == "products" {
        if let Some(v) = &r.target.variants {
            let picks = match product {
                None => !v.is_empty(),
                Some(p) => v.contains_key(p),
            };
            if picks {
                return 4.0;
            }
        }
    }
    match r.target.kind.as_str() {
        "products" => 3.0,
        "collections" | "tags" | "types" => 2.0,
        "all" => 1.0,
        _ => 0.0,
    }
}

fn lower(s: &str) -> String {
    js_trim(s).to_lowercase()
}

/// `ruleMatchesItem`.
pub fn matches_item(r: &RouteRule, item: &CartItem) -> bool {
    let values = &r.target.values;
    match r.target.kind.as_str() {
        "all" => true,
        "products" => {
            if !values.contains(&item.product_id) {
                return false;
            }
            match r.target.variants.as_ref().and_then(|v| v.get(&item.product_id)) {
                None => true,
                Some(picked) => item.variant_id.as_ref().is_some_and(|v| picked.contains(v)),
            }
        }
        "collections" => item.collection_ids.iter().any(|c| values.contains(c)),
        "tags" => {
            let wanted: Vec<String> = values.iter().map(|v| lower(v)).collect();
            item.tags.iter().any(|t| wanted.contains(&lower(t)))
        }
        "types" => item.product_type.as_ref().is_some_and(|t| values.iter().any(|v| lower(v) == lower(t))),
        // An unknown kind: `switch` falls through to undefined.
        _ => false,
    }
}

/// Most specific first, then highest placed (a stable sort).
pub fn sort_by_rank(v: &mut [&RouteRule]) {
    v.sort_by(|a, b| {
        let d = specificity(b, None) - specificity(a, None);
        let d = if d != 0.0 { d } else { a.position - b.position };
        d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
    });
}

/// The rules live for an option.
pub fn live_for<'a>(rules: &'a [RouteRule], option_id: &str) -> Vec<&'a RouteRule> {
    rules.iter().filter(|r| r.enabled && r.for_option(option_id)).collect()
}

/// The winning rules for one item (most specific kind among its hits) and all its hits.
pub fn item_hits<'a>(live: &[&'a RouteRule], item: &CartItem) -> (Vec<&'a RouteRule>, Vec<&'a RouteRule>) {
    let hits: Vec<&RouteRule> = live.iter().copied().filter(|r| matches_item(r, item)).collect();
    let best = hits.iter().map(|r| specificity(r, Some(&item.product_id))).fold(0.0, f64::max);
    let win = hits.iter().copied().filter(|r| specificity(r, Some(&item.product_id)) == best).collect();
    (win, hits)
}

pub struct RuleMatch<'a> {
    pub winners: Vec<&'a RouteRule>,
    pub outranked: Vec<&'a RouteRule>,
}

fn push_unique<'a>(v: &mut Vec<&'a RouteRule>, r: &'a RouteRule) {
    if !v.iter().any(|x| std::ptr::eq(*x, r)) {
        v.push(r);
    }
}

/// `matchRules`.
pub fn match_rules<'a>(rules: &'a [RouteRule], option_id: &str, items: &[CartItem]) -> RuleMatch<'a> {
    let live = live_for(rules, option_id);
    let mut matched = Vec::new();
    let mut winning = Vec::new();
    for item in items {
        let (win, hits) = item_hits(&live, item);
        for r in hits {
            push_unique(&mut matched, r);
        }
        for r in win {
            push_unique(&mut winning, r);
        }
    }
    let mut outranked: Vec<&RouteRule> = matched.into_iter().filter(|r| !winning.iter().any(|w| std::ptr::eq(*w, *r))).collect();
    sort_by_rank(&mut winning);
    sort_by_rank(&mut outranked);
    RuleMatch { winners: winning, outranked }
}

/// `RulePool`.
pub struct RulePool<'a> {
    pub applied: Vec<&'a RouteRule>,
    pub overruled: Vec<&'a RouteRule>,
    pub default_route: Option<(Selector, String, bool)>,
    pub alternatives: Vec<Selector>,
    pub insurance_required: bool,
}

fn allows(r: &RouteRule, route: &Route) -> bool {
    r.routes.iter().any(|s| selector_matches(route, s))
}

/// `poolAllows`.
pub fn pool_allows(pool: &RulePool, route: &Route) -> bool {
    pool.applied.iter().all(|r| allows(r, route))
}

/// `rulePool`.
pub fn rule_pool<'a>(matching: &[&'a RouteRule], candidates: &[Route], outranked: &[&'a RouteRule]) -> RulePool<'a> {
    let mut ranked = matching.to_vec();
    sort_by_rank(&mut ranked);
    let Some(top) = ranked.first().copied() else {
        return RulePool { applied: vec![], overruled: outranked.to_vec(), default_route: None, alternatives: vec![], insurance_required: false };
    };
    let common = candidates.iter().any(|route| ranked.iter().all(|r| allows(r, route)));
    let applied: Vec<&RouteRule> = if common { ranked.clone() } else { vec![top] };
    let with_default = applied.iter().find(|r| r.default_route.is_some());
    let mut overruled: Vec<&RouteRule> = if common { vec![] } else { ranked[1..].to_vec() };
    overruled.extend_from_slice(outranked);
    RulePool {
        default_route: with_default.map(|r| (r.default_route.clone().unwrap(), r.id.clone(), r.force_route)),
        alternatives: top.alternatives.clone(),
        insurance_required: applied.iter().any(|r| r.insurance == "required"),
        applied,
        overruled,
    }
}
