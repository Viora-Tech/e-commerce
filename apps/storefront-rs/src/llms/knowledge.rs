//! packages/core/src/sales-channels/knowledge.ts: parseAgentKnowledge, publishedFacts and
//! factLines, with the zod rules of KnowledgeFactSchema (a broken fact is dropped on its own).
use super::js::zstr_trim;
use serde_json::Value;

/// KNOWLEDGE_FACTS keys in page order, with KNOWLEDGE_LABELS.
const FACTS: &[(&str, &str)] = &[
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

const TEXT_MAX: usize = 600;
const TAGS_MAX: usize = 12;
const FAQ_MAX: usize = 8;

struct Fact {
    text: String,
    tags: Vec<String>,
    faq: Vec<(String, String)>,
    published: bool,
}

/// zod array of `item` with `.max(max).default([])`.
fn zarray<T>(v: Option<&Value>, max: usize, item: impl Fn(&Value) -> Option<T>) -> Option<Vec<T>> {
    match v {
        None => Some(Vec::new()),
        Some(Value::Array(a)) => {
            let out: Option<Vec<T>> = a.iter().map(item).collect();
            out.filter(|o| o.len() <= max)
        }
        _ => None,
    }
}

/// KnowledgeFactSchema; None when the fact fails (its `.catch(undefined)` drops it).
fn parse_fact(v: &Value) -> Option<Fact> {
    let o = v.as_object()?;
    let text = zstr_trim(o.get("text"), 0, TEXT_MAX, Some(""))?;
    let tags = zarray(o.get("tags"), TAGS_MAX, |t| zstr_trim(Some(t), 1, 60, None))?;
    let faq = zarray(o.get("faq"), FAQ_MAX, |f| {
        let fo = f.as_object()?;
        let q = zstr_trim(fo.get("q"), 1, 200, None)?;
        let a = zstr_trim(fo.get("a"), 1, TEXT_MAX, None)?;
        Some((q, a))
    })?;
    // published: z.boolean().catch(false); source and updatedAt catch too, so never fail.
    let published = matches!(o.get("published"), Some(Value::Bool(true)));
    Some(Fact { text, tags, faq, published })
}

/// The llms.txt lines of every published store fact: publishedFacts + factLines, in key order.
pub(crate) fn published_fact_lines(prefs: Option<&Value>) -> Vec<String> {
    let raw = prefs.and_then(|p| p.as_object()).and_then(|o| o.get("agentKnowledge"));
    let facts = match raw {
        None | Some(Value::Null) => return Vec::new(),
        Some(Value::Object(o)) => match o.get("facts") {
            Some(Value::Object(f)) => f,
            // `.catch({})`: no facts.
            _ => return Vec::new(),
        },
        // Not an object: the whole parse fails, EMPTY_KNOWLEDGE.
        Some(_) => return Vec::new(),
    };
    let mut lines = Vec::new();
    for (key, label) in FACTS {
        let Some(fact) = facts.get(*key).and_then(parse_fact) else { continue };
        let empty = fact.text.is_empty() && fact.tags.is_empty() && fact.faq.is_empty();
        if empty || !fact.published {
            continue;
        }
        if !fact.faq.is_empty() {
            for (q, a) in &fact.faq {
                lines.push(format!("Q: {q}"));
                lines.push(format!("A: {a}"));
            }
        } else if !fact.tags.is_empty() {
            lines.push(format!("{label}: {}", fact.tags.join(", ")));
        } else if !fact.text.is_empty() {
            lines.push(format!("{label}: {}", fact.text));
        }
    }
    lines
}
