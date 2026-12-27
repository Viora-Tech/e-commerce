//! `WorkflowDefinitionSchema.safeParse` (packages/core/src/automations/definition.ts): the stored
//! shape and its tree checks. A definition that fails either is skipped, as in TS. Returns the
//! parts the tick reads (trigger config, start, dedupe minutes), with zod's trims applied.

use serde_json::{Map, Value as Json};
use std::collections::{HashMap, HashSet};

const MAX_WORKFLOW_NODES: usize = 50;
const MAX_FIND_RECORDS: f64 = 100.0;
const MAX_RULE_DEPTH: usize = 2;
const MIN_WAIT_MINUTES: f64 = 1.0;
const MAX_WAIT_MINUTES: f64 = 60.0 * 24.0 * 60.0;

const RULE_OPERATORS: [&str; 20] = [
    "eq", "neq", "gt", "gte", "lt", "lte", "contains", "not_contains", "starts_with", "is_empty", "is_not_empty", "includes", "not_includes", "is_one_of", "before", "after", "within_last_days", "older_than_days", "is_true", "is_false",
];

/// The parsed definition, as far as the tick needs it.
#[derive(Clone, Debug)]
pub struct Definition {
    /// The nodes by id as stored (zod's defaults are read where used).
    pub nodes: Map<String, Json>,
    pub trigger_config: Map<String, Json>,
    pub start: Option<String>,
    pub dedupe_minutes: Option<i64>,
}

/// JS `\s` (`String.prototype.trim`).
fn js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
        || ('\u{2000}'..='\u{200a}').contains(&c)
}

pub(super) fn trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}

pub(super) fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `NodeIdSchema`: trimmed, 1–40, `[A-Za-z0-9_-]`.
fn node_id(v: &Json) -> Option<String> {
    let s = trim(v.as_str()?);
    let ok = (1..=40).contains(&len16(s)) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    ok.then(|| s.to_string())
}

/// `NodeIdSchema.nullable()`: the key must be there; null or an id.
fn nullable_id(o: &Map<String, Json>, k: &str) -> Option<Option<String>> {
    match o.get(k)? {
        Json::Null => Some(None),
        v => node_id(v).map(Some),
    }
}

/// `PieceIdSchema`.
fn piece_id(v: &Json) -> bool {
    let Some(s) = v.as_str() else { return false };
    let s = trim(s);
    if !(1..=80).contains(&len16(s)) {
        return false;
    }
    regex::Regex::new(r"^([a-z][a-z0-9-]*/)?[a-z][a-z0-9_.-]*$").expect("piece").is_match(s)
}

fn label_ok(o: &Map<String, Json>) -> bool {
    o.get("label").is_none_or(|l| l.as_str().is_some_and(|s| len16(trim(s)) <= 120))
}

fn int_in(v: &Json, min: f64, max: f64) -> bool {
    v.as_f64().is_some_and(|n| n.fract() == 0.0 && n >= min && n <= max)
}

/// `RuleSchema`.
pub(super) fn rule(v: &Json) -> bool {
    let Some(o) = v.as_object() else { return false };
    let field = o.get("field").and_then(Json::as_str).map(trim);
    let field_ok = field.is_some_and(|f| (1..=120).contains(&len16(f)) && regex::Regex::new(r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$").expect("field").is_match(f));
    field_ok
        && o.get("op").and_then(Json::as_str).is_some_and(|op| RULE_OPERATORS.contains(&op))
        && o.get("quantifier").is_none_or(|q| matches!(q.as_str(), Some("any" | "all" | "none")))
}

/// `RuleGroupSchema`: the group's depth when valid (a member that parses as a rule is a rule).
fn group_depth(v: &Json) -> Option<usize> {
    let o = v.as_object()?;
    if !matches!(o.get("join").and_then(Json::as_str), Some("and" | "or")) {
        return None;
    }
    let rules = o.get("rules")?.as_array()?;
    if rules.len() > 30 {
        return None;
    }
    let mut depth = 1;
    for r in rules {
        if rule(r) {
            continue;
        }
        depth = depth.max(1 + group_depth(r)?);
    }
    Some(depth)
}

#[derive(Debug)]
struct Node {
    kind: String,
    id: String,
    children: Vec<Option<String>>,
    /// condition / find: rule depth; condition: empty rules.
    rule_depth: usize,
    empty_rules: bool,
    source: Option<String>,
}

/// One node of `WorkflowNodeSchema` (a discriminated union on `kind`).
fn node(v: &Json) -> Option<Node> {
    let o = v.as_object()?;
    let kind = o.get("kind")?.as_str()?;
    let id = node_id(o.get("id")?)?;
    if !label_ok(o) {
        return None;
    }
    let next = nullable_id(o, "next")?;
    let mut n = Node { kind: kind.to_string(), id, children: vec![], rule_depth: 0, empty_rules: false, source: None };
    match kind {
        "condition" => {
            let depth = group_depth(o.get("rules")?)?;
            let otherwise = nullable_id(o, "otherwise")?;
            if o.get("otherwiseStops").is_some_and(|b| !b.is_boolean()) {
                return None;
            }
            n.rule_depth = depth;
            n.empty_rules = o["rules"]["rules"].as_array().is_some_and(Vec::is_empty);
            n.children = vec![next, otherwise];
        }
        "action" => {
            if !piece_id(o.get("action")?) {
                return None;
            }
            if o.get("config").is_some_and(|c| !c.is_object()) || o.get("onError").is_some_and(|e| !matches!(e.as_str(), Some("stop" | "continue"))) || o.get("needsApproval").is_some_and(|b| !b.is_boolean()) {
                return None;
            }
            n.children = vec![next];
        }
        "wait" => {
            if !int_in(o.get("minutes")?, MIN_WAIT_MINUTES, MAX_WAIT_MINUTES) {
                return None;
            }
            n.children = vec![next];
        }
        "find" => {
            if !matches!(o.get("resource").and_then(Json::as_str), Some("order" | "customer" | "product")) || !int_in(o.get("limit")?, 1.0, MAX_FIND_RECORDS) {
                return None;
            }
            n.rule_depth = group_depth(o.get("rules")?)?;
            n.children = vec![next];
        }
        "forEach" => {
            n.source = Some(node_id(o.get("source")?)?);
            let body = nullable_id(o, "body")?;
            n.children = vec![body, next];
        }
        _ => return None,
    }
    Some(n)
}

/// The definition when it passes the schema and the tree checks; None otherwise.
pub fn parse(raw: &Json) -> Option<Definition> {
    let o = raw.as_object()?;
    if o.get("schemaVersion").is_some_and(|v| v.as_f64() != Some(1.0)) {
        return None;
    }
    let trigger = o.get("trigger")?.as_object()?;
    if !piece_id(trigger.get("type")?) {
        return None;
    }
    let trigger_config = match trigger.get("config") {
        None => Map::new(),
        Some(Json::Object(c)) => c.clone(),
        Some(_) => return None,
    };
    let start = nullable_id(o, "start")?;
    let mut nodes: Vec<(String, Node)> = vec![];
    let mut raw_nodes = Map::new();
    for (k, v) in o.get("nodes")?.as_object()? {
        let key = node_id(&Json::String(k.clone()))?;
        let n = node(v)?;
        raw_nodes.insert(key.clone(), v.clone());
        match nodes.iter_mut().find(|(kk, _)| *kk == key) {
            Some(slot) => slot.1 = n,
            None => nodes.push((key, n)),
        }
    }
    let settings = match o.get("settings") {
        None => Map::new(),
        Some(Json::Object(s)) => s.clone(),
        Some(_) => return None,
    };
    if settings.get("exitOnOrder").is_some_and(|b| !b.is_boolean()) {
        return None;
    }
    let dedupe = match settings.get("dedupeMinutes") {
        None => None,
        Some(v) if int_in(v, 0.0, 86_400.0) => v.as_f64().map(|n| n as i64),
        Some(_) => return None,
    };
    if !tree_ok(&start, &nodes) {
        return None;
    }
    Some(Definition { nodes: raw_nodes, trigger_config, start, dedupe_minutes: dedupe })
}

/// `definitionIssues(def).length === 0`.
fn tree_ok(start: &Option<String>, nodes: &[(String, Node)]) -> bool {
    if nodes.len() > MAX_WORKFLOW_NODES {
        return false;
    }
    let by_id: HashMap<&str, &Node> = nodes.iter().map(|(k, n)| (k.as_str(), n)).collect();
    for (k, n) in nodes {
        if n.id != *k {
            return false;
        }
        if (n.kind == "condition" || n.kind == "find") && n.rule_depth > MAX_RULE_DEPTH {
            return false;
        }
        if n.kind == "condition" && n.empty_rules {
            return false;
        }
    }
    let mut parents: HashMap<String, String> = HashMap::new();
    let mut claim = |child: &Option<String>, parent: &str| -> bool {
        let Some(c) = child else { return true };
        if !by_id.contains_key(c.as_str()) || parents.contains_key(c) {
            return false;
        }
        parents.insert(c.clone(), parent.to_string());
        true
    };
    if !claim(start, "start") {
        return false;
    }
    for (_, n) in nodes {
        for c in &n.children {
            if !claim(c, &n.id) {
                return false;
            }
        }
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut stack: Vec<String> = start.iter().filter(|s| by_id.contains_key(s.as_str())).cloned().collect();
    while let Some(id) = stack.pop() {
        if !seen.insert(id.clone()) {
            return false;
        }
        let Some(n) = by_id.get(id.as_str()) else { continue };
        let mut uniq: Vec<&String> = vec![];
        for c in n.children.iter().flatten() {
            if !uniq.contains(&c) {
                uniq.push(c);
            }
        }
        for c in uniq {
            if parents.get(c).map(String::as_str) == Some(n.id.as_str()) {
                stack.push(c.clone());
            }
        }
    }
    if nodes.iter().any(|(k, _)| !seen.contains(k)) {
        return false;
    }
    // For each: a Find records above it; no wait or second loop in its body.
    for (_, n) in nodes.iter().filter(|(_, n)| n.kind == "forEach") {
        let source = n.source.clone().unwrap_or_default();
        let mut above = vec![];
        let mut at = parents.get(&n.id).cloned();
        while let Some(p) = at {
            if p == "start" || above.contains(&p) {
                break;
            }
            above.push(p.clone());
            at = parents.get(&p).cloned();
        }
        if by_id.get(source.as_str()).map(|s| s.kind.as_str()) != Some("find") || !above.contains(&source) {
            return false;
        }
        let mut stack: Vec<String> = n.children[0].iter().cloned().collect();
        let mut seen = HashSet::new();
        while let Some(id) = stack.pop() {
            let Some(inner) = by_id.get(id.as_str()) else { continue };
            if !seen.insert(id.clone()) {
                continue;
            }
            if inner.kind == "wait" || inner.kind == "forEach" {
                return false;
            }
            stack.extend(inner.children.iter().flatten().cloned());
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn shapes_and_trees() {
        let ok = json!({ "trigger": { "type": "schedule", "config": { "every": "day" } }, "start": "a",
            "nodes": { "a": { "kind": "wait", "id": "a", "minutes": 5, "next": "b" }, "b": { "kind": "action", "id": "b", "action": "order.add_tags", "next": null } } });
        let d = parse(&ok).unwrap();
        assert_eq!(d.start.as_deref(), Some("a"));
        let mut bad = ok.clone();
        bad["nodes"]["b"]["next"] = json!("a");
        assert!(parse(&bad).is_none(), "cycle / shared child");
        let mut loose = ok.clone();
        loose["nodes"]["c"] = json!({ "kind": "wait", "id": "c", "minutes": 5, "next": null });
        assert!(parse(&loose).is_none(), "unreachable");
        let mut missing = ok.clone();
        missing["nodes"]["b"].as_object_mut().unwrap().remove("next");
        assert!(parse(&missing).is_none(), "next is required");
        assert!(parse(&json!({ "trigger": { "type": "schedule" }, "start": null, "nodes": {} })).is_some());
        assert!(parse(&json!({ "trigger": { "type": "Bad Type" }, "start": null, "nodes": {} })).is_none());
    }
}
