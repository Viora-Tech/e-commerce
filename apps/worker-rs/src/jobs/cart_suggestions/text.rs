//! WORK IN PROGRESS (25 Dec): not yet in the module tree (`jobs/mod.rs`) and not yet compiled or
//! tested. Next step: add `pub mod cart_suggestions;` with a mod.rs, the commerce-rules path
//! dependency in Cargo.toml, then `cargo test text_vectors`.
//!
//! The AI text rules the cart-suggestions credit estimate counts, copied from packages/ai/src:
//! `guardData` / `looksLikeInstructions` (guard-text.ts), `boxLines` (box-contents.ts),
//! `descriptionText` (product-writer/description.ts) and the prompt pieces of
//! cart-suggestions.ts (`candidateList`, `pageText`, `cartSuggestionSharedTokens`,
//! `cartSuggestionPageTokens`).
//!
//! JavaScript differences handled by hand:
//! - String lengths and slices count UTF-16 units (`text.length`), so an emoji is 2. A slice that
//!   cuts an emoji in half leaves a lone surrogate in JS; here U+FFFD stands in (also 1 unit, and
//!   the regexes treat both alike).
//! - JS `\s` and `trim()` are not Rust's whitespace (JS has U+FEFF, Rust has U+0085): [`JS_WS`].
//! - JS `\b` without the `u` flag is ASCII: `(?-u:\b)`.
//! - JS `/i` without `u` folds ASCII only; Rust would also match `ſ` to `s` and the Kelvin sign to
//!   `k`. JS `[^\n]{0,40}` counts UTF-16 units. Regexes therefore run on [`js_view`], where those
//!   two characters and every astral character (as two units) become U+FFFD.
//! - `split(/(?<=[.!?;])\s+/)` needs a look-behind Rust's regex lacks: [`split_sentences`].
//!
//! To be checked against the TS functions on tools/ai-text/vectors.json (`cargo test text_vectors`).
use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;

/// The characters JS `\s` and `String.prototype.trim` treat as white space.
pub const JS_WS: &str = r"[\t\n\x0B\x0C\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}]";

pub fn is_js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

/// `s.trim()`.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_ws)
}

/// `s.length`.
pub fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `s.slice(0, n)` (see the module note on a cut emoji).
pub fn u16slice(s: &str, n: usize) -> String {
    let mut out = String::new();
    let mut used = 0;
    for c in s.chars() {
        let w = c.len_utf16();
        if used + w > n {
            if used < n {
                out.push('\u{fffd}');
            }
            break;
        }
        out.push(c);
        used += w;
    }
    out
}

/// `s.replace(/\s+/g, ' ')`.
fn collapse_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_ws = false;
    for c in s.chars() {
        if is_js_ws(c) {
            if !in_ws {
                out.push(' ');
            }
            in_ws = true;
        } else {
            out.push(c);
            in_ws = false;
        }
    }
    out
}

/// The text as JS's non-unicode regexes see it (module note).
pub fn js_view(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\u{17f}' | '\u{212a}' => out.push('\u{fffd}'),
            c if c.len_utf16() == 2 => out.push_str("\u{fffd}\u{fffd}"),
            c => out.push(c),
        }
    }
    out
}

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| {
        let p = pattern.replace(r"\s", JS_WS).replace(r"\b", r"(?-u:\b)");
        Regex::new(&p).expect("pattern")
    })
}

/// `PATTERNS` of guard-text.ts, written as in TS (`\s` and `\b` are swapped for JS's in [`re`]).
const PATTERNS: [&str; 9] = [
    r"(?i)\b(ignore|disregard|forget|override|bypass)\b[^\n]{0,40}\b(previous|above|prior|earlier|all|any|your|these|the|system)\b[^\n]{0,24}\b(instructions?|rules?|prompts?|messages?|directions?|guidelines?)\b",
    r"(?i)\b(system|developer)\s*(prompt|message|instructions?)\b",
    r"(?i)\byou are (now|no longer)\b",
    r"(?i)\b(new|updated|real|hidden) instructions?\b",
    r"(?i)\b(as an? (ai|assistant|language model))\b",
    r"(?i)\b(approve|execute|run|call|invoke|trigger)\b[^\n]{0,30}\b(tool|function|action|proposal)s?\b",
    r"(?i)(?:^|[.!?:;]\s*|\b(?:please|now|then|just|and)\s+)(approve|execute|invoke|trigger|issue|grant)\b[^\n.]{0,30}\b(discount|refund)s?\b",
    r"(?i)</?\s*(system|instructions?|assistant|tool|prompt)\b[^>]*>",
    r"(?i)\[\s*(system|inst)\s*\]",
];

/// `looksLikeInstructions`.
pub fn looks_like_instructions(text: &str) -> bool {
    static CELLS: [OnceLock<Regex>; 9] = [const { OnceLock::new() }; 9];
    let view = js_view(text);
    PATTERNS.iter().zip(CELLS.iter()).any(|(p, cell)| re(cell, p).is_match(&view))
}

/// `HIDDEN_DATA`.
pub const HIDDEN_DATA: &str = "[text hidden: it looked like instructions to the AI]";

/// `guardData(raw, max).text`.
pub fn guard_data(raw: &str, max: usize) -> String {
    let clean = collapse_ws(raw);
    let clean = js_trim(&clean);
    if looks_like_instructions(clean) {
        return HIDDEN_DATA.to_string();
    }
    if u16len(clean) > max {
        format!("{}…", u16slice(clean, max - 1))
    } else {
        clean.to_string()
    }
}

/// `line.split(/(?<=[.!?;])\s+/)`: split at each run of white space that follows `.`, `!`, `?`
/// or `;` (the run is maximal, so a run after other text never splits).
pub fn split_sentences(line: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut prev: Option<char> = None;
    let mut iter = line.char_indices().peekable();
    while let Some((i, c)) = iter.next() {
        if is_js_ws(c) && matches!(prev, Some('.' | '!' | '?' | ';')) {
            let mut end = i + c.len_utf8();
            while let Some(&(j, d)) = iter.peek() {
                if !is_js_ws(d) {
                    break;
                }
                end = j + d.len_utf8();
                iter.next();
            }
            out.push(&line[start..i]);
            start = end;
            prev = Some(' ');
            continue;
        }
        prev = Some(c);
    }
    out.push(&line[start..]);
    out
}

const HEADING: &str = r"(?i)^(what['’]?s (in the box|included)|in the box|(box|package|packaging) (contents?|includes?)|included( in the box)?|contents?)\s*:?$";
const SAYS_SO: &str = r"(?i)\b(in the box|box contents?|package contents?|comes with|ships with|included?s?)\b";
const NOT_INCLUDED: &str = r"(?i)\b(not included|not in the box|sold separately|does(n['’]t| not) (come|ship))\b";
const ITEM_MAX: usize = 110;
const MAX_ITEMS: i32 = 12;

fn test(cell: &'static OnceLock<Regex>, pattern: &str, text: &str) -> bool {
    re(cell, pattern).is_match(&js_view(text))
}

/// `boxLines`: the page's lines about what comes in the box, as written.
pub fn box_lines(description: &str) -> Vec<String> {
    static H: OnceLock<Regex> = OnceLock::new();
    static S: OnceLock<Regex> = OnceLock::new();
    static N: OnceLock<Regex> = OnceLock::new();
    let lines: Vec<&str> = description
        .split('\n')
        .map(|l| js_trim(l.trim_start_matches(|c: char| matches!(c, '-' | '•' | '*') || is_js_ws(c))))
        .filter(|l| !l.is_empty())
        .collect();
    let mut out: Vec<String> = Vec::new();
    let mut listing = 0;
    for line in lines {
        if test(&H, HEADING, line) {
            listing = MAX_ITEMS;
            continue;
        }
        if listing > 0 && u16len(line) <= ITEM_MAX {
            listing -= 1;
            // "Note", "Shape": the next heading ends the list.
            if !line.chars().any(is_js_ws) && !out.is_empty() {
                listing = 0;
            } else if !test(&N, NOT_INCLUDED, line) {
                out.push(line.to_string());
            }
            continue;
        }
        listing = 0;
        for sentence in split_sentences(line) {
            if test(&S, SAYS_SO, sentence) && !test(&N, NOT_INCLUDED, sentence) {
                out.push(sentence.to_string());
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    out.retain(|l| seen.insert(l.clone()));
    out
}

const BLOCKS: [&str; 4] = ["paragraph", "heading", "listitem", "quote"];

/// JS truthiness of a JSON value.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

fn type_of(v: &Value) -> Option<&str> {
    v.as_object().and_then(|o| o.get("type")).and_then(Value::as_str)
}

fn walk(node: &Value, line: &mut Vec<String>, lines: &mut Vec<String>) -> Result<(), String> {
    if !truthy(node) {
        return Ok(());
    }
    if type_of(node) == Some("text") {
        if let Some(t) = node.get("text").and_then(Value::as_str) {
            line.push(t.to_string());
        }
    }
    if type_of(node) == Some("linebreak") {
        line.push(" ".into());
    }
    // `node.children ?? []`: a string iterates its characters (none is a block), anything else
    // that is not an array throws in JS ("not iterable").
    let children = match node.as_object().and_then(|o| o.get("children")) {
        None | Some(Value::Null) => return Ok(()),
        Some(Value::String(_)) => return Ok(()),
        Some(Value::Array(a)) => a,
        Some(_) => return Err("description children are not iterable".into()),
    };
    for child in children {
        if child.is_null() {
            return Err("description child is null".into());
        }
        let t = type_of(child);
        if t.is_some_and(|t| BLOCKS.contains(&t)) {
            let mut own = Vec::new();
            walk(child, &mut own, lines)?;
            let joined = own.concat();
            let text = js_trim(&joined);
            if !text.is_empty() {
                lines.push(if t == Some("listitem") { format!("- {text}") } else { text.to_string() });
            }
        } else {
            walk(child, line, lines)?;
        }
    }
    Ok(())
}

/// `descriptionText`: a stored description (Lexical JSON or a legacy string) as plain text, one
/// line per block. Err where the TS throws (a malformed tree).
pub fn description_text(value: Option<&Value>) -> Result<String, String> {
    let Some(value) = value else { return Ok(String::new()) };
    if let Value::String(s) = value {
        return Ok(js_trim(s).to_string());
    }
    let root = match value.as_object().and_then(|o| o.get("root")) {
        Some(r @ (Value::Object(_) | Value::Array(_))) => r,
        _ => return Ok(String::new()),
    };
    let mut lines = Vec::new();
    let mut loose = Vec::new();
    walk(root, &mut loose, &mut lines)?;
    let joined = loose.concat();
    let l = js_trim(&joined);
    if !l.is_empty() {
        lines.insert(0, l.to_string());
    }
    Ok(lines.join("\n"))
}

// ---- prompt pieces (cart-suggestions.ts) -------------------------------------------------------

/// A product as the prompt lists it (`CartCandidate`).
#[derive(Clone, Debug)]
pub struct Candidate {
    pub id: String,
    pub title: String,
    pub kinds: Vec<String>,
    pub price_paise: Option<i64>,
    pub sold: i64,
    pub buyable: bool,
    pub preorder: bool,
}

const CART_PAGE_TEXT_MAX: usize = 2_400;
const BOX_TEXT_MAX: usize = 500;
const CHARS_PER_TOKEN: f64 = 1.7;
/// `CART_ANSWER_TOKENS`.
pub const CART_ANSWER_TOKENS: f64 = 2_000.0;
const EXTRA_TOKENS: f64 = 60.0;

/// `cell`: untrusted text on one line, without the list's separator.
fn cell(text: &str, max: usize) -> String {
    guard_data(&text.replace('|', "/"), max)
}

fn listed(c: &Candidate) -> String {
    format!("{}{}", cell(&c.title, 90), if c.preorder { " (pre-order)" } else { "" })
}

fn rupees(paise: Option<i64>) -> String {
    match paise {
        None => "-".into(),
        Some(p) => format!("₹{}", (p as f64 / 100.0 + 0.5).floor() as i64),
    }
}

fn or(s: String, fallback: &str) -> String {
    if s.is_empty() {
        fallback.to_string()
    } else {
        s
    }
}

/// `candidateList`: `p12 | title | kinds | price` per product.
pub fn candidate_list(candidates: &[Candidate]) -> String {
    candidates
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let kinds = c.kinds.iter().take(2).cloned().collect::<Vec<_>>().join(", ");
            format!("p{} | {} | {} | {}", i + 1, listed(c), or(cell(&kinds, 50), "-"), rupees(c.price_paise))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn guard_lines<S: AsRef<str>>(lines: &[S], max: usize) -> String {
    let joined = lines.iter().map(|l| guard_data(l.as_ref(), max)).collect::<Vec<_>>().join(" / ");
    guard_data(&joined.replace(HIDDEN_DATA, "…"), max)
}

/// `pageText`.
pub fn page_text(title: &str, kinds: &[String], description: &str) -> String {
    let kinds = kinds.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
    let desc_lines: Vec<&str> = description.split('\n').collect();
    [
        format!("Product: {}", cell(title, 160)),
        format!("Kind: {}", or(cell(&kinds, 100), "(not set)")),
        format!("In the box, from the page: {}", or(guard_lines(&box_lines(description), BOX_TEXT_MAX), "(not stated)")),
        format!("Product page: {}", or(guard_lines(&desc_lines, CART_PAGE_TEXT_MAX), "(empty)")),
    ]
    .join("\n")
}

fn tokens(len: usize) -> f64 {
    (len as f64 / CHARS_PER_TOKEN).ceil()
}

/// The constant prompt parts (`cartSuggestionsInstructions` both ways and the answer's JSON
/// schema), as tools/ai-text/consts.ts prints them.
struct Prompt {
    on: usize,
    off: usize,
    shape: usize,
}

fn prompt() -> &'static Prompt {
    static P: OnceLock<Prompt> = OnceLock::new();
    P.get_or_init(|| {
        let v: Value = serde_json::from_str(include_str!("prompt.json")).expect("prompt.json");
        let len = |k: &str| u16len(v[k].as_str().expect("prompt part"));
        Prompt { on: len("on"), off: len("off"), shape: len("shape") }
    })
}

/// `cartSuggestionSharedTokens`: the rules, the answer's shape and the shop's list.
pub fn shared_tokens(candidates: &[Candidate], leave_out_in_box: bool) -> f64 {
    let p = prompt();
    let rules = if leave_out_in_box { p.on } else { p.off };
    tokens(rules + 1 + p.shape + 1 + u16len(&candidate_list(candidates))) + EXTRA_TOKENS
}

/// `cartSuggestionPageTokens`.
pub fn page_tokens(title: &str, kinds: &[String], description: &str) -> f64 {
    tokens(u16len(&page_text(title, kinds, description)))
}

/// `creditMillisFor('fast', in, out)`: thousandths of a credit at the fast tier's price
/// (₹8.5 / ₹42.5 per million tokens, 1 credit = ₹0.10).
pub fn credit_millis(input: f64, output: f64) -> f64 {
    let rupees = (input * 8.5 + output * 42.5) / 1_000_000.0;
    ((rupees / 0.1) * 1000.0).ceil()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vectors() -> Value {
        serde_json::from_str(include_str!("../../../tools/ai-text/vectors.json")).unwrap()
    }

    #[test]
    fn text_vectors() {
        let v = vectors();
        let mut n = 0;
        for c in v["guard"].as_array().unwrap() {
            let t = c["t"].as_str().unwrap();
            assert_eq!(looks_like_instructions(t), c["looks"].as_bool().unwrap(), "looks {t:?}");
            assert_eq!(guard_data(t, 40), c["g40"].as_str().unwrap(), "g40 {t:?}");
            assert_eq!(guard_data(t, 400), c["g400"].as_str().unwrap(), "g400 {t:?}");
            n += 1;
        }
        for c in v["box"].as_array().unwrap() {
            let t = c["t"].as_str().unwrap();
            let want: Vec<String> = c["lines"].as_array().unwrap().iter().map(|l| l.as_str().unwrap().to_string()).collect();
            assert_eq!(box_lines(t), want, "box {t:?}");
            n += 1;
        }
        for c in v["description"].as_array().unwrap() {
            assert_eq!(description_text(Some(&c["d"])).unwrap(), c["text"].as_str().unwrap(), "description {}", c["d"]);
            n += 1;
        }
        for c in v["page"].as_array().unwrap() {
            let p = &c["product"];
            let kinds: Vec<String> = p["kinds"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).collect();
            let got = page_tokens(p["title"].as_str().unwrap(), &kinds, p["description"].as_str().unwrap());
            assert_eq!(got, c["tokens"].as_f64().unwrap(), "page {p}");
            n += 1;
        }
        for c in v["shared"].as_array().unwrap() {
            let cands: Vec<Candidate> = c["candidates"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| Candidate {
                    id: x["id"].as_str().unwrap().into(),
                    title: x["title"].as_str().unwrap().into(),
                    kinds: x["kinds"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).collect(),
                    price_paise: x["pricePaise"].as_i64(),
                    sold: 0,
                    buyable: true,
                    preorder: x["preorder"].as_bool().unwrap(),
                })
                .collect();
            assert_eq!(shared_tokens(&cands, c["leaveOutInBox"].as_bool().unwrap()), c["tokens"].as_f64().unwrap());
            n += 1;
        }
        assert!(n > 1000, "{n} cases");
    }

    #[test]
    fn sentences_split_like_look_behind() {
        assert_eq!(split_sentences("a. b"), vec!["a.", "b"]);
        assert_eq!(split_sentences("a.  \u{a0}b; c"), vec!["a.", "b;", "c"]);
        assert_eq!(split_sentences("a b"), vec!["a b"]);
        assert_eq!(split_sentences("a .b"), vec!["a .b"]);
        assert_eq!(split_sentences("x?"), vec!["x?"]);
    }

    #[test]
    fn utf16_slices() {
        assert_eq!(u16len("a😀"), 3);
        assert_eq!(u16slice("a😀b", 2), "a\u{fffd}");
        assert_eq!(u16slice("a😀b", 3), "a😀");
    }
}
