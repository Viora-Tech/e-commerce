//! Ask AI change proposals, part A (services/ai/assistant/actions/*.ts): what every action
//! shares (`resolve.ts`: names to the store's own rows, money and India-time days, `listed`;
//! `late-checks.ts` `lateDateCheck`; `descriptionFromText` / `descriptionText` from
//! @commerce/ai), and three actions: `proposeDiscount` (discount.ts), `proposeCollection`
//! (collection.ts) and `proposeOrderNote` (order-note.ts), each with `propose`, `execute` and
//! `undo`. Part B (`askai_actions_b.rs`) holds the price change and the product update.
//!
//! Money on the cards is `formatMoney(paise, 'INR')` (not whole: ₹99.50 keeps its paise) and
//! days are India time: the callers only reach here for INR / Asia/Kolkata stores (the four
//! approval procedures hand any other store back before a step that formats).
use super::askai_kit::{day, problem, ActErr};
use super::kit_writes_a::{now as now_ms, slugify};
use super::writes::NEW_ID_SQL;
use super::{exec_c, query_c, query_one_c, query_opt_c, Out, R};
use crate::Ctx;
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde_json::{json, Map, Value};
use std::sync::OnceLock;
use uuid::Uuid;

pub(super) type AR<T> = Result<T, ActErr>;

/// TS `ActionEnv` without the transaction (that is `ctx.tx`) and the store (INR, India time).
pub(super) struct Env {
    pub user_id: String,
    pub email: String,
    /// `env.now`: one clock read per request (milliseconds, like a JS Date).
    pub now: DateTime<Utc>,
}

/// What `propose` hands back: the summary line, the card (`preview`) and `resolved`.
pub(super) struct Proposal {
    pub summary: String,
    pub preview: Value,
    pub resolved: Value,
}

/// What `execute` hands back (`Executed`).
pub(super) struct Executed {
    pub message: String,
    pub href: Option<String>,
    pub result: Map<String, Value>,
    /// `undo`; None for `null`.
    pub undo: Option<Value>,
}

/// `ASSISTANT_LIMITS.maxItemsPerAction`.
pub(super) const MAX_ITEMS: usize = 200;

pub(super) fn fallback(why: impl Into<String>) -> ActErr {
    ActErr::Out(Out::Fallback(why.into()))
}

// ---- small JS copies ---------------------------------------------------------------------------

/// JS `trim()` whitespace (also `\s` in a JS regex).
pub(super) fn is_js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

pub(super) fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_ws)
}

pub(super) fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `s.trim().toLowerCase()`.
pub(super) fn norm(s: &str) -> String {
    js_trim(s).to_lowercase()
}

/// JS `Math.round`: halves toward +∞.
pub(super) fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `String(n)` for a JS number.
pub(super) fn js_num(n: f64) -> String {
    if !n.is_finite() {
        return if n.is_nan() { "NaN".into() } else if n > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if n == 0.0 {
        return "0".into();
    }
    let a = n.abs();
    if n.fract() == 0.0 && a < 1e21 {
        return format!("{n:.0}");
    }
    if a < 1e-6 || a >= 1e21 {
        // JS writes 1e-7, 1.5e+21; Rust's {:e} writes 1e-7, 1.5e21.
        let s = format!("{n:e}");
        return match s.split_once('e') {
            Some((m, e)) if !e.starts_with('-') => format!("{m}e+{e}"),
            _ => s,
        };
    }
    format!("{n}")
}

/// A JS number as JSON (`JSON.stringify`): whole numbers without a fraction.
pub(super) fn jnum(n: f64) -> Value {
    super::askai_kit::js_number(n)
}

/// JSON as JS holds it after `JSON.parse`: a whole float (5.0) is the number 5.
pub(super) fn norm_json(v: &Value) -> Value {
    match v {
        Value::Number(n) if n.as_i64().is_none() && n.as_u64().is_none() => n.as_f64().map(jnum).unwrap_or(Value::Null),
        Value::Array(a) => Value::Array(a.iter().map(norm_json).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), norm_json(x))).collect()),
        other => other.clone(),
    }
}

pub(super) fn s<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str)
}

pub(super) fn f(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_f64)
}

/// A string list (`z.array(z.string())`), absent = empty.
pub(super) fn strs(v: &Value, k: &str) -> Vec<String> {
    v.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// `formatMoney(paise, 'INR')`: ₹1,999 for whole rupees, ₹99.50 otherwise.
pub(super) fn rupees(paise: i64) -> String {
    let neg = paise < 0;
    let a = paise.unsigned_abs();
    let whole = super::askai_kit::group_en_in(&(a / 100).to_string());
    let frac = a % 100;
    let body = if frac == 0 { format!("₹{whole}") } else { format!("₹{whole}.{frac:02}") };
    if neg {
        format!("-{body}")
    } else {
        body
    }
}

/// `toMinor(rupees)`: `Math.round(major * 100)`.
pub(super) fn to_minor(major: f64) -> i64 {
    js_round(major * 100.0) as i64
}

/// `listed(items, n)`: the first `n`, then "and N more".
pub(super) fn listed(items: &[String], n: usize) -> String {
    if items.len() <= n {
        return items.join(", ");
    }
    format!("{} and {} more", items[..n].join(", "), items.len() - n)
}

fn quoted(items: &[String]) -> Vec<String> {
    items.iter().map(|m| format!("\"{m}\"")).collect()
}

/// `text.charAt(0).toUpperCase() + text.slice(1)`.
pub(super) fn cap_first(text: &str) -> String {
    let mut c = text.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// `cut(text, max)`: at most `max` UTF-16 units, the last one an ellipsis. A cut inside an emoji
/// (TS would store a lone surrogate) hands back.
pub(super) fn cut(text: &str, max: usize) -> AR<String> {
    if u16len(text) > max {
        let head = super::ai_client::u16slice(text, max - 1).ok_or_else(|| fallback("cut inside an emoji (TS keeps a lone surrogate)"))?;
        Ok(format!("{head}…"))
    } else {
        Ok(text.to_string())
    }
}

fn row(label: &str, before: &str, after: &str) -> Value {
    json!({ "label": label, "before": before, "after": after })
}

pub(super) fn line(label: &str, value: impl Into<String>) -> Value {
    json!({ "label": label, "value": value.into() })
}

pub(super) fn preview_row(label: &str, before: &str, after: &str) -> Value {
    row(label, before, after)
}

// ---- days (India time) ---------------------------------------------------------------------------

/// A `YYYY-MM-DD` day: its start in India time, or a day JS turns into an Invalid Date.
#[derive(Clone, Copy)]
pub(super) enum Day {
    At(DateTime<Utc>),
    Bad,
}

/// `dayOf(env, value)`: null for blank, a problem for anything not shaped like a day.
pub(super) fn day_of(value: Option<&str>) -> AR<Option<Day>> {
    let Some(v) = value.filter(|v| !v.is_empty()) else { return Ok(None) };
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$").expect("day re"));
    if !re.is_match(v) {
        return Err(problem(format!("\"{v}\" is not a date like 2026-10-20.")));
    }
    let (y, m, d): (i32, u32, u32) = (v[0..4].parse().unwrap_or(0), v[5..7].parse().unwrap_or(0), v[8..10].parse().unwrap_or(0));
    // `new Date('YYYY-MM-DDT00:00:00.000Z')`: day 30/31 of a short month rolls over; month 0/13
    // or day 0/32+ is an Invalid Date.
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return Ok(Some(Day::Bad));
    }
    if y < 1946 {
        // India's offset differed before 1946 (tz database); not worth copying.
        return Err(fallback("a day before 1946 (another India-time offset)"));
    }
    let first = NaiveDate::from_ymd_opt(y, m, 1).ok_or_else(|| fallback("day out of range"))?;
    let date = first + Duration::days(i64::from(d) - 1);
    let midnight = date.and_hms_opt(0, 0, 0).ok_or_else(|| fallback("day"))?.and_utc();
    Ok(Some(Day::At(midnight - Duration::minutes(super::askai_kit::IST_MIN))))
}

/// `shortDay(env, at)`: "5 Sept".
pub(super) fn short_day(at: DateTime<Utc>) -> String {
    day(at)
}

/// `lateDateCheck`: a discount whose dates went stale while it waited is refused.
fn late_date_check(env: &Env, code: Option<&str>, starts: Option<DateTime<Utc>>, ends: Option<DateTime<Utc>>) -> AR<()> {
    let code = code.unwrap_or("This discount");
    if let (Some(e), Some(st)) = (ends, starts) {
        if e <= st {
            return Err(problem(format!(
                "{code} was not created: it would end ({}) before it starts ({}). Ask again with new dates.",
                short_day(e),
                short_day(st)
            )));
        }
    }
    if let Some(e) = ends {
        if e < env.now {
            return Err(problem(format!("{code} was not created: its last day ({}) passed while it waited for approval. Ask again with new dates.", short_day(e))));
        }
    }
    Ok(())
}

fn parse_iso(v: Option<&Value>) -> AR<Option<DateTime<Utc>>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(t)) if t.is_empty() => Ok(None),
        Some(Value::String(t)) => DateTime::parse_from_rfc3339(t).map(|d| Some(d.with_timezone(&Utc))).map_err(|_| fallback("stored discount date TS would read differently")),
        Some(_) => Err(fallback("stored discount date not a string")),
    }
}

// ---- finding the store's rows ----------------------------------------------------------------------

pub(super) struct Found {
    pub id: Uuid,
    pub title: String,
    pub handle: String,
    pub kind: String,
}

/// `findCollections`: by title or handle (case-insensitive), each once, in the order asked.
pub(super) async fn find_collections(ctx: &Ctx<'_>, names: &[String]) -> R<(Vec<Found>, Vec<String>)> {
    let wanted: Vec<String> = names.iter().map(|n| norm(n)).filter(|w| !w.is_empty()).collect();
    if wanted.is_empty() {
        return Ok((vec![], vec![]));
    }
    let rows = query_c(
        ctx,
        r#"select "id", "title", "handle", "kind" from "collection" where (lower("collection"."title") = any($1) or "collection"."handle" = any($1))"#,
        &[&wanted],
    )
    .await?;
    let rows: Vec<Found> = rows.iter().map(|r| Found { id: r.get(0), title: r.get(1), handle: r.get(2), kind: r.get(3) }).collect();
    let mut found: Vec<&Found> = Vec::new();
    for w in &wanted {
        if let Some(hit) = rows.iter().find(|r| norm(&r.title) == *w || r.handle == *w) {
            if !found.iter().any(|x| x.id == hit.id) {
                found.push(hit);
            }
        }
    }
    let missing: Vec<String> = names.iter().filter(|n| !rows.iter().any(|r| norm(&r.title) == norm(n) || r.handle == norm(n))).cloned().collect();
    let found = found.into_iter().map(|x| Found { id: x.id, title: x.title.clone(), handle: x.handle.clone(), kind: x.kind.clone() }).collect();
    Ok((found, missing))
}

/// `findProductsByName`: by handle or exact title (case-insensitive), in the database's order.
pub(super) async fn find_products(ctx: &Ctx<'_>, names: &[String]) -> R<(Vec<Found>, Vec<String>)> {
    let wanted: Vec<String> = names.iter().map(|n| norm(n)).filter(|w| !w.is_empty()).take(MAX_ITEMS).collect();
    if wanted.is_empty() {
        return Ok((vec![], vec![]));
    }
    let rows = query_c(
        ctx,
        r#"select "id", "title", "handle" from "product" where ("product"."is_system_test" = false and ("product"."handle" = any($1) or lower("product"."title") = any($1)))"#,
        &[&wanted],
    )
    .await?;
    let found: Vec<Found> = rows.iter().map(|r| Found { id: r.get(0), title: r.get(1), handle: r.get(2), kind: String::new() }).collect();
    let missing = names.iter().filter(|n| !found.iter().any(|r| r.handle == norm(n) || norm(&r.title) == norm(n))).cloned().collect();
    Ok((found, missing))
}

/// `oneProduct`: by handle or title, else the first title containing the name.
pub(super) async fn one_product(ctx: &Ctx<'_>, name: &str) -> AR<Found> {
    let (found, _) = find_products(ctx, &[name.to_string()]).await?;
    if let Some(p) = found.into_iter().next() {
        return Ok(p);
    }
    let pattern = format!("%{}%", js_trim(name).replace(['%', '_'], ""));
    let like = query_opt_c(ctx, r#"select "id", "title", "handle" from "product" where ("product"."is_system_test" = false and "product"."title" ilike $1) limit 1"#, &[&pattern]).await?;
    match like {
        Some(r) => Ok(Found { id: r.get(0), title: r.get(1), handle: r.get(2), kind: String::new() }),
        None => Err(problem(format!("No product called \"{name}\" in this store. Use findProducts to look it up."))),
    }
}

// ---- rich text (@commerce/ai product-writer/description.ts) ---------------------------------------

fn block(kind: &str, children: Vec<Value>, extra: Vec<(&str, Value)>) -> Value {
    let mut m = Map::new();
    m.insert("type".into(), json!(kind));
    m.insert("format".into(), json!(""));
    m.insert("indent".into(), json!(0));
    m.insert("version".into(), json!(1));
    m.insert("direction".into(), Value::Null);
    m.insert("children".into(), Value::Array(children));
    for (k, v) in extra {
        m.insert(k.into(), v);
    }
    Value::Object(m)
}

fn text_node(value: &str) -> Value {
    json!({ "type": "text", "text": value, "format": 0, "detail": 0, "mode": "normal", "style": "", "version": 1 })
}

/// `descriptionFromText`: paragraphs split on blank lines, `- ` lines as a bullet list.
pub(super) fn description_from_text(value: &str) -> Value {
    let mut nodes = Vec::new();
    for chunk in split_blank_lines(value) {
        let lines: Vec<&str> = chunk.split('\n').map(js_trim).filter(|l| !l.is_empty()).collect();
        if lines.is_empty() {
            continue;
        }
        let bullets: Vec<&str> = lines.iter().copied().filter(|l| bullet_rest(l).is_some()).collect();
        if bullets.len() == lines.len() {
            let items: Vec<Value> = bullets
                .iter()
                .enumerate()
                .map(|(i, l)| block("listitem", vec![text_node(bullet_rest(l).unwrap_or(l))], vec![("value", json!(i + 1))]))
                .collect();
            nodes.push(block("list", items, vec![("listType", json!("bullet")), ("start", json!(1)), ("tag", json!("ul"))]));
        } else {
            nodes.push(block("paragraph", vec![text_node(&lines.join(" "))], vec![("textFormat", json!(0)), ("textStyle", json!(""))]));
        }
    }
    json!({ "root": block("root", nodes, vec![]) })
}

/// `value.split(/\n\s*\n/)`.
fn split_blank_lines(value: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let b = value.as_bytes();
    let mut i = 0;
    while i < value.len() {
        if b[i] == b'\n' {
            // \s* then \n (greedy \s* backtracks to the last newline it can end on).
            let rest = &value[i + 1..];
            let mut last_nl: Option<usize> = None;
            let mut off = 0;
            for c in rest.chars() {
                if !is_js_ws(c) {
                    break;
                }
                if c == '\n' {
                    last_nl = Some(off);
                }
                off += c.len_utf8();
            }
            if let Some(nl) = last_nl {
                out.push(&value[start..i]);
                start = i + 1 + nl + 1;
                i = start;
                continue;
            }
        }
        i += 1;
    }
    out.push(&value[start..]);
    out
}

/// `/^[-•*]\s+/`: the text after the bullet, when the line is one.
fn bullet_rest(line: &str) -> Option<&str> {
    let mut cs = line.char_indices();
    let (_, first) = cs.next()?;
    if !matches!(first, '-' | '•' | '*') {
        return None;
    }
    let after = &line[first.len_utf8()..];
    let rest = after.trim_start_matches(is_js_ws);
    if rest.len() == after.len() {
        return None;
    }
    Some(rest)
}

/// `descriptionText`: a stored description as plain text, one line per block.
pub(super) fn description_text(value: &Value) -> String {
    if let Value::String(t) = value {
        return js_trim(t).to_string();
    }
    const BLOCKS: [&str; 4] = ["paragraph", "heading", "listitem", "quote"];
    fn walk(node: &Value, line: &mut String, lines: &mut Vec<String>) {
        if node.get("type").and_then(Value::as_str) == Some("text") {
            if let Some(t) = node.get("text").and_then(Value::as_str) {
                line.push_str(t);
            }
        }
        if node.get("type").and_then(Value::as_str) == Some("linebreak") {
            line.push(' ');
        }
        let empty = vec![];
        let children = node.get("children").and_then(Value::as_array).unwrap_or(&empty);
        for child in children {
            let kind = child.get("type").and_then(Value::as_str).unwrap_or("");
            if BLOCKS.contains(&kind) {
                let mut own = String::new();
                walk(child, &mut own, lines);
                let text = js_trim(&own).to_string();
                if !text.is_empty() {
                    lines.push(if kind == "listitem" { format!("- {text}") } else { text });
                }
            } else {
                walk(child, line, lines);
            }
        }
    }
    let Some(root) = value.get("root").filter(|r| r.is_object()) else { return String::new() };
    let mut lines = Vec::new();
    let mut loose = String::new();
    walk(root, &mut loose, &mut lines);
    let loose = js_trim(&loose).to_string();
    if !loose.is_empty() {
        lines.insert(0, loose);
    }
    lines.join("\n")
}

// ---- proposeDiscount -----------------------------------------------------------------------------

const DAY_MS: i64 = 86_400_000;
const BAD_DATE: &str = "Invalid input: expected date, received Date";

pub(super) fn discount_edit_fields(raw: &Value) -> Vec<Value> {
    vec![
        edit("code", "text", raw.get("code")),
        edit("value", "number", raw.get("value")),
        edit("startsOn", "date", raw.get("startsOn")),
        edit("endsOn", "date", raw.get("endsOn")),
    ]
}

/// One `EditField`: `{ key, kind, value }` (`value ?? null`).
pub(super) fn edit(key: &str, kind: &str, value: Option<&Value>) -> Value {
    json!({ "key": key, "kind": kind, "value": value.cloned().unwrap_or(Value::Null) })
}

/// Zod's messages for a string's min / max (UTF-16 units) and a regex.
pub(super) fn string_issues(text: &str, min: Option<usize>, max: Option<usize>) -> Vec<String> {
    let n = u16len(text);
    let mut out = Vec::new();
    if let Some(m) = min.filter(|m| n < *m) {
        out.push(format!("Too small: expected string to have >={m} characters"));
    }
    if let Some(m) = max.filter(|m| n > *m) {
        out.push(format!("Too big: expected string to have <={m} characters"));
    }
    out
}

fn is_code(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

struct Targets {
    ids: Vec<Uuid>,
    names: Vec<String>,
    products: i64,
}

async fn discount_targets(ctx: &Ctx<'_>, raw: &Value) -> AR<Targets> {
    match s(raw, "appliesTo").unwrap_or("all") {
        "collections" => {
            let (found, missing) = find_collections(ctx, &strs(raw, "collections")).await?;
            if !missing.is_empty() {
                return Err(problem(format!("No collection called {}. Use listCollections to see them.", listed(&quoted(&missing), 3))));
            }
            if found.is_empty() {
                return Err(problem("Name at least one collection."));
            }
            let ids: Vec<Uuid> = found.iter().map(|c| c.id).collect();
            let n = query_one_c(ctx, r#"select count(*) from "collection_product" where "collection_product"."collection_id" = any($1)"#, &[&ids]).await?;
            Ok(Targets { ids, names: found.into_iter().map(|c| c.title).collect(), products: n.get::<_, i64>(0) })
        }
        "products" => {
            let (found, missing) = find_products(ctx, &strs(raw, "products")).await?;
            if !missing.is_empty() {
                return Err(problem(format!("No product called {}.", listed(&quoted(&missing), 3))));
            }
            if found.is_empty() {
                return Err(problem("Name at least one product."));
            }
            let n = found.len() as i64;
            Ok(Targets { ids: found.iter().map(|p| p.id).collect(), names: found.into_iter().map(|p| p.title).collect(), products: n })
        }
        _ => Ok(Targets { ids: vec![], names: vec![], products: 0 }),
    }
}

pub(super) async fn discount_propose(ctx: &Ctx<'_>, env: &Env, raw: &Value) -> AR<Proposal> {
    let code: String = s(raw, "code").unwrap_or("").to_uppercase().chars().filter(|c| !is_js_ws(*c)).collect();
    let clash = query_opt_c(ctx, r#"select "id" from "discount" where "discount"."code" = $1"#, &[&code]).await?;
    if clash.is_some() {
        return Err(problem(format!("The code {code} is already used by another discount. Pick another code.")));
    }
    let ty = s(raw, "type").unwrap_or("percent");
    let value = f(raw, "value");
    let falsy = |v: Option<f64>| v.is_none_or(|x| x == 0.0);
    if ty == "percent" && (falsy(value) || value.unwrap_or(0.0) < 1.0 || value.unwrap_or(0.0) > 90.0) {
        return Err(problem("A percent discount must be between 1% and 90%."));
    }
    if ty == "amount" && (falsy(value) || value.unwrap_or(0.0) < 1.0) {
        return Err(problem("Say how many rupees off."));
    }
    let starts = day_of(s(raw, "startsOn"))?;
    let ends = day_of(s(raw, "endsOn"))?.map(|d| match d {
        Day::At(t) => Day::At(t + Duration::milliseconds(DAY_MS - 60_000)),
        Day::Bad => Day::Bad,
    });
    if let Some(Day::At(e)) = ends {
        if e < env.now {
            return Err(problem("The end date is in the past."));
        }
    }
    let targets = discount_targets(ctx, raw).await?;
    let applies = s(raw, "appliesTo").unwrap_or("all");
    let title = s(raw, "title").filter(|t| !t.is_empty()).map(String::from).unwrap_or_else(|| code.clone());
    let method = match ty {
        "freeShipping" => "free_shipping",
        "amount" => "fixed",
        _ => "percent",
    };
    let v = value.unwrap_or(0.0);
    let minor_value: i64 = match ty {
        "percent" => js_round(v * 100.0) as i64,
        "amount" => to_minor(v),
        _ => 0,
    };
    let minimum = f(raw, "minimumOrderRupees").filter(|m| *m != 0.0);
    let usage = f(raw, "usageLimit");
    let first_time = raw.get("firstTimeOnly") == Some(&Value::Bool(true));
    // DiscountInputSchema.safeParse: the issues it can raise for this input, in its order.
    let mut issues: Vec<String> = string_issues(js_trim(&title), Some(1), Some(120));
    let ct = js_trim(&code);
    issues.extend(string_issues(ct, Some(2), Some(40)));
    if !is_code(ct) {
        issues.push("Use letters, numbers and hyphens only".into());
    }
    for id in &targets.ids {
        if !super::kit_writes_a::is_uuid(&id.to_string()) {
            issues.push("Invalid UUID".into());
        }
    }
    if matches!(starts, Some(Day::Bad)) {
        issues.push(BAD_DATE.into());
    }
    if matches!(ends, Some(Day::Bad)) {
        issues.push(BAD_DATE.into());
    }
    if let (Some(Day::At(st)), Some(Day::At(e))) = (starts, ends) {
        if e <= st {
            issues.push("End must be after start".into());
        }
    }
    if !issues.is_empty() {
        return Err(problem(issues.join(". ")));
    }
    let at = |d: Option<Day>| match d {
        Some(Day::At(t)) => Some(t),
        _ => None,
    };
    let (starts_at, ends_at) = (at(starts), at(ends));
    let iso = |d: Option<DateTime<Utc>>| d.map(|t| json!(crate::rpc::iso(&t))).unwrap_or(Value::Null);
    let parsed = json!({
        "title": js_trim(&title),
        "kind": "code",
        "code": ct.to_uppercase(),
        "method": method,
        "value": minor_value,
        "minSubtotalPaise": minimum.map(|m| json!(to_minor(m))).unwrap_or(Value::Null),
        "appliesTo": applies,
        "appliesToIds": targets.ids.iter().map(|i| i.to_string()).collect::<Vec<_>>(),
        "shippingStates": [],
        "customerEligibility": if first_time { "first_time" } else { "all" },
        "eligibleIds": [],
        "combinesWith": { "products": false, "order": false, "shipping": false },
        "usageLimit": usage.map(jnum).unwrap_or(Value::Null),
        "startsAt": iso(starts_at),
        "endsAt": iso(ends_at),
        "status": "active",
    });
    let scope = if applies == "all" {
        "everything".to_string()
    } else {
        format!("{} {}", if applies == "collections" { "collection" } else { "product" }, listed(&targets.names, 3))
    };
    let when = if starts_at.is_some() || ends_at.is_some() {
        format!("{} to {}", starts_at.map(short_day).unwrap_or_else(|| "now".into()), ends_at.map(short_day).unwrap_or_else(|| "no end date".into()))
    } else {
        "starts now, no end date".to_string()
    };
    let amount = match ty {
        "freeShipping" => "Free shipping".to_string(),
        "amount" => format!("{} off", rupees(to_minor(v))),
        _ => format!("{}% off", js_num(v)),
    };
    let mut lines = vec![
        line("Amount", amount.clone()),
        line("Applies to", if applies == "all" { "All products".to_string() } else { format!("{} ({} products)", listed(&targets.names, 3), targets.products) }),
        line("Active", cap_first(&when)),
        line("Customers", if first_time { "First-time buyers" } else { "All customers" }),
        line("Minimum order", minimum.map(|m| rupees(to_minor(m))).unwrap_or_else(|| "None".into())),
        line("Uses", usage.map(|u| format!("{} in total", js_num(u))).unwrap_or_else(|| "No limit".into())),
        line("Combines with", "No other discounts"),
    ];
    if ends_at.is_some() {
        lines.push(line("Ends at", "11:59 pm on the last day (India time)"));
    }
    let shown_code = ct.to_uppercase();
    Ok(Proposal {
        summary: format!("Create discount {shown_code}: {} {scope}, {when}", amount.to_lowercase()),
        resolved: json!({ "discount": parsed, "targets": targets.names }),
        preview: json!({
            "title": format!("Create discount {shown_code}"),
            "lines": lines,
            "rows": [],
            "more": 0,
            "count": targets.products,
            "undoable": true,
            "notes": [],
        }),
    })
}

pub(super) async fn discount_execute(ctx: &Ctx<'_>, env: &Env, resolved: &Value) -> AR<Executed> {
    let d = resolved.get("discount").cloned().unwrap_or(Value::Null);
    let starts = parse_iso(d.get("startsAt"))?;
    let ends = parse_iso(d.get("endsAt"))?;
    late_date_check(env, s(&d, "code"), starts, ends)?;
    // `DiscountInputSchema.parse` again, then `createDiscount` (`toRow`, `assertCodeFree`).
    let kind = s(&d, "kind").unwrap_or("");
    if kind != "code" {
        return Err(fallback("stored discount is not a code discount"));
    }
    let code = s(&d, "code").filter(|c| !c.is_empty()).map(|c| js_trim(c).to_uppercase());
    let title = s(&d, "title").unwrap_or("").to_string();
    let method = s(&d, "method").unwrap_or("percent").to_string();
    let applies = s(&d, "appliesTo").unwrap_or("all").to_string();
    let ids: Vec<String> = strs(&d, "appliesToIds");
    let ty = if method == "free_shipping" {
        "shipping"
    } else if applies == "all" {
        "order"
    } else {
        "products"
    };
    let int = |k: &str| -> AR<Option<i32>> {
        match d.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(v) => v.as_i64().and_then(|n| i32::try_from(n).ok()).map(Some).ok_or_else(|| fallback(format!("stored discount {k}"))),
        }
    };
    let value: i32 = if method == "free_shipping" { 0 } else { int("value")?.unwrap_or(0) };
    let min_sub = int("minSubtotalPaise")?;
    let usage = int("usageLimit")?;
    let elig = s(&d, "customerEligibility").unwrap_or("all").to_string();
    let combines = d.get("combinesWith").cloned().unwrap_or(json!({ "products": false, "order": false, "shipping": false }));
    let status = s(&d, "status").unwrap_or("active").to_string();
    if let Some(c) = &code {
        if query_opt_c(ctx, r#"select "id" from "discount" where "discount"."code" = $1"#, &[c]).await?.is_some() {
            return Err(problem(format!("Code {c} is already in use")));
        }
    }
    let applies_ids = if applies == "all" { json!([]) } else { json!(ids) };
    let empty = json!([]);
    let none_i: Option<i32> = None;
    let none_v: Option<Value> = None;
    let at = now_ms();
    let r = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "discount" ("id", "store_id", "title", "kind", "code", "method", "value", "min_subtotal_paise", "min_quantity", "applies_to", "applies_to_ids", "product_values", "type", "bxgy", "combos", "shipping_states", "max_shipping_paise", "customer_eligibility", "eligible_ids", "combines_with", "usage_limit", "usage_per_customer", "starts_at", "ends_at", "status", "updated_at") values ({NEW_ID_SQL}, $1, $2, 'code', $3, $4, $5, $6, $7, $8, $9, $10, $11, $10, $10, $12, $7, $13, $12, $14, $15, $7, $16, $17, $18, $19) returning "id", "code", "title""#),
        &[&ctx.scope.member.store_id, &title, &code, &method, &value, &min_sub, &none_i, &applies, &applies_ids, &none_v, &ty, &empty, &elig, &combines, &usage, &starts, &ends, &status, &at],
    )
    .await?;
    let id: Uuid = r.get(0);
    let saved_code: Option<String> = r.get(1);
    let saved_title: String = r.get(2);
    let mut result = Map::new();
    result.insert("discountId".into(), json!(id.to_string()));
    result.insert("code".into(), json!(saved_code));
    Ok(Executed {
        message: format!("Discount {} created", saved_code.clone().unwrap_or(saved_title)),
        href: Some(format!("/discounts/{id}")),
        result,
        undo: Some(json!({ "discountId": id.to_string() })),
    })
}

pub(super) async fn discount_undo(ctx: &Ctx<'_>, undo: &Value) -> AR<String> {
    let id: Uuid = s(undo, "discountId").and_then(|x| x.parse().ok()).ok_or_else(|| fallback("stored undo without a discount id"))?;
    let managed: Option<String> = query_opt_c(ctx, r#"select "managed_by" from "discount" where "discount"."id" = $1"#, &[&id]).await?.and_then(|r| r.get(0));
    if managed.is_some_and(|m| !m.is_empty()) {
        return Err(fallback("an app owns the discount (TS throws DiscountManaged)"));
    }
    let row = query_opt_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2 returning "code", "title""#, &[&now_ms(), &id]).await?;
    let Some(r) = row else { return Err(problem("That discount no longer exists.")) };
    let code: Option<String> = r.get(0);
    let title: String = r.get(1);
    Ok(format!("Discount {} switched off", code.unwrap_or(title)))
}

// ---- proposeCollection -----------------------------------------------------------------------------

pub(super) fn collection_edit_fields(raw: &Value) -> Vec<Value> {
    vec![edit("title", "text", raw.get("title")), edit("limit", "number", raw.get("limit"))]
}

type Param = Box<dyn tokio_postgres::types::ToSql + Sync + Send>;

/// `pickProducts`: named products, or a title search / tag, leaving out `exclude`.
async fn pick_products(ctx: &Ctx<'_>, raw: &Value, exclude: &[Uuid]) -> AR<Vec<Found>> {
    let names = strs(raw, "products");
    if !names.is_empty() {
        let (found, missing) = find_products(ctx, &names).await?;
        if !missing.is_empty() {
            return Err(problem(format!("No product called {}.", listed(&quoted(&missing), 3))));
        }
        return Ok(found.into_iter().filter(|p| !exclude.contains(&p.id)).collect());
    }
    let mut wh: Vec<String> = vec![r#""product"."is_system_test" = false"#.into(), r#""product"."status" <> 'archived'"#.into()];
    let mut p: Vec<Param> = Vec::new();
    let mut picks = 0;
    if let Some(q) = s(raw, "search").map(js_trim).filter(|q| !q.is_empty()) {
        p.push(Box::new(format!("%{}%", q.replace(['%', '_'], ""))));
        wh.push(format!(r#""product"."title" ilike ${}"#, p.len()));
        picks += 1;
    }
    if let Some(t) = s(raw, "tag").map(js_trim).filter(|t| !t.is_empty()) {
        p.push(Box::new(vec![t.to_string()]));
        wh.push(format!(r#""product"."tags" @> ${}"#, p.len()));
        picks += 1;
    }
    if picks == 0 {
        return Err(problem("Say which products: names, a title search or a tag."));
    }
    if !exclude.is_empty() {
        p.push(Box::new(exclude.to_vec()));
        wh.push(format!(r#""product"."id" <> all(${})"#, p.len()));
    }
    let limit = raw.get("limit").and_then(Value::as_i64).unwrap_or(50);
    p.push(Box::new(limit));
    let q = format!(r#"select "id", "title", "handle" from "product" where ({}) order by "product"."title" asc limit ${}"#, wh.join(" and "), p.len());
    // rust-api-ok: fixed fragments; values are bound
    let rows = query_c(ctx, &q, &super::kit_writes_c::params(&p)).await?;
    Ok(rows.iter().map(|r| Found { id: r.get(0), title: r.get(1), handle: r.get(2), kind: String::new() }).collect())
}

pub(super) async fn collection_propose(ctx: &Ctx<'_>, raw: &Value) -> AR<Proposal> {
    let raw_title = s(raw, "title").unwrap_or("");
    let mut existing: Option<(Uuid, String)> = None;
    let mut members: Vec<Uuid> = Vec::new();
    if let Some(name) = s(raw, "collection").filter(|c| !c.is_empty()) {
        let (found, _) = find_collections(ctx, &[name.to_string()]).await?;
        let Some(hit) = found.into_iter().next() else {
            return Err(problem(format!("No collection called \"{name}\".")));
        };
        if hit.kind != "manual" {
            return Err(problem(format!("\"{}\" picks its products by rules, so products cannot be added by hand.", hit.title)));
        }
        members = query_c(ctx, r#"select "product_id" from "collection_product" where "collection_product"."collection_id" = $1"#, &[&hit.id]).await?.iter().map(|r| r.get(0)).collect();
        existing = Some((hit.id, hit.title));
    } else {
        let clash = query_opt_c(ctx, r#"select "id" from "collection" where "collection"."title" = $1"#, &[&js_trim(raw_title)]).await?;
        if clash.is_some() {
            return Err(problem(format!("A collection called \"{raw_title}\" already exists. Add to it instead, or pick another name.")));
        }
    }
    let picked = pick_products(ctx, raw, &members).await?;
    if picked.is_empty() {
        return Err(problem("No matching products found (or they are all in it already)."));
    }
    let title = existing.as_ref().map(|e| e.1.clone()).unwrap_or_else(|| js_trim(raw_title).to_string());
    let n = picked.len();
    let noun = if n == 1 { "product" } else { "products" };
    let description = s(raw, "description").map(js_trim).filter(|d| !d.is_empty());
    let rows: Vec<Value> = picked.iter().take(50).map(|p| row(&p.title, "", "Added")).collect();
    Ok(Proposal {
        summary: if existing.is_some() { format!("Add {n} {noun} to collection {title}") } else { format!("Add {n} {noun} to new collection {title}") },
        resolved: json!({
            "mode": if existing.is_some() { "add" } else { "create" },
            "collectionId": existing.as_ref().map(|e| json!(e.0.to_string())).unwrap_or(Value::Null),
            "title": title,
            "description": description,
            "productIds": picked.iter().map(|p| p.id.to_string()).collect::<Vec<_>>(),
        }),
        preview: json!({
            "title": if existing.is_some() { format!("Add {n} {noun} to {title}") } else { format!("Create collection {title}") },
            "lines": [
                line("Collection", if existing.is_some() { format!("{title} (has {})", members.len()) } else { format!("{title} (new, manual)") }),
                line("Products", n.to_string()),
            ],
            "rows": rows,
            "more": n.saturating_sub(50),
            "count": n,
            "undoable": true,
            "notes": if existing.is_some() { vec![] } else { vec!["The new collection is visible in your store once approved."] },
        }),
    })
}

fn uuids(v: &Value, k: &str) -> AR<Vec<Uuid>> {
    v.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| fallback(format!("stored {k}")))?
        .iter()
        .map(|x| x.as_str().and_then(|t| t.parse().ok()).ok_or_else(|| fallback(format!("stored {k}"))))
        .collect()
}

/// `uniqueCollectionHandle` (copy of kit_writes_c's): the slug, else slug-2, slug-3, ...
async fn unique_collection_handle(ctx: &Ctx<'_>, base: &str) -> AR<String> {
    let slug = slugify(base).ok_or_else(|| fallback("handle: non-ASCII text (slugify)"))?;
    let slug = if slug.is_empty() { "collection".to_string() } else { slug };
    let like = format!("{slug}-%");
    let rows = query_c(ctx, r#"select "id"::text, "handle" from "collection" where "collection"."handle" = $1 OR "collection"."handle" LIKE $2"#, &[&slug, &like]).await?;
    let taken: Vec<String> = rows.iter().map(|r| r.get(1)).collect();
    if !taken.contains(&slug) {
        return Ok(slug);
    }
    let mut n = 2;
    loop {
        let c = format!("{slug}-{n}");
        if !taken.contains(&c) {
            return Ok(c);
        }
        n += 1;
    }
}

pub(super) async fn collection_execute(ctx: &Ctx<'_>, resolved: &Value) -> AR<Executed> {
    let wanted = uuids(resolved, "productIds")?;
    let own: Vec<Uuid> = query_c(ctx, r#"select "id" from "product" where "product"."id" = any($1)"#, &[&wanted]).await?.iter().map(|r| r.get(0)).collect();
    let product_ids: Vec<Uuid> = wanted.into_iter().filter(|id| own.contains(id)).collect();
    let title = s(resolved, "title").unwrap_or("").to_string();
    let store = ctx.scope.member.store_id;
    let ids_json: Vec<String> = product_ids.iter().map(|i| i.to_string()).collect();
    if s(resolved, "mode") == Some("create") {
        // `createCollection` (manual): handle, row, then members in the order given.
        let description = s(resolved, "description").filter(|d| !d.is_empty()).map(description_from_text);
        let handle = unique_collection_handle(ctx, &title).await?;
        let rules = json!({ "match": "all", "conditions": [] });
        let r = query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "collection" ("id", "store_id", "handle", "title", "description", "image_media_id", "kind", "rules", "sort_order", "seo_title", "seo_description", "status") values ({NEW_ID_SQL}, $1, $2, $3, $4, null, 'manual', $5, 'manual', null, null, 'active') returning "id""#),
            &[&store, &handle, &title, &description, &rules],
        )
        .await?;
        let id: Uuid = r.get(0);
        exec_c(ctx, r#"delete from "collection_product" where "collection_product"."collection_id" = $1"#, &[&id]).await?;
        if !product_ids.is_empty() {
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "collection_product" ("id", "store_id", "collection_id", "product_id", "position") select {NEW_ID_SQL}, $1, $2, m.pid, (m.n - 1)::int from unnest($3::uuid[]) with ordinality as m(pid, n) order by m.n"#),
                &[&store, &id, &product_ids],
            )
            .await?;
        }
        let n = product_ids.len();
        let mut result = Map::new();
        result.insert("collectionId".into(), json!(id.to_string()));
        result.insert("added".into(), json!(n));
        return Ok(Executed {
            message: format!("Collection {title} created with {n} products"),
            href: Some(format!("/products/collections/{id}")),
            result,
            undo: Some(json!({ "mode": "create", "collectionId": id.to_string(), "productIds": ids_json })),
        });
    }
    let cid: Uuid = s(resolved, "collectionId").and_then(|x| x.parse().ok()).ok_or_else(|| fallback("stored collectionId"))?;
    if query_opt_c(ctx, r#"select "id" from "collection" where "collection"."id" = $1"#, &[&cid]).await?.is_none() {
        return Err(problem("That collection no longer exists."));
    }
    let present: Vec<Uuid> = query_c(ctx, r#"select "product_id" from "collection_product" where "collection_product"."collection_id" = $1"#, &[&cid]).await?.iter().map(|r| r.get(0)).collect();
    let fresh: Vec<Uuid> = product_ids.into_iter().filter(|id| !present.contains(id)).collect();
    if !fresh.is_empty() {
        // `appendToCollections`: after the collection's last position, a link already there kept.
        let last = query_opt_c(ctx, r#"select max("position") from "collection_product" where "collection_product"."collection_id" = any($1) group by "collection_product"."collection_id""#, &[&vec![cid]]).await?;
        let start: i32 = last.and_then(|r| r.get::<_, Option<i32>>(0)).map(|p| p + 1).unwrap_or(0);
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "collection_product" ("id", "store_id", "collection_id", "product_id", "position") select {NEW_ID_SQL}, $1, $2, m.pid, ($3::int + m.n - 1)::int from unnest($4::uuid[]) with ordinality as m(pid, n) order by m.n on conflict do nothing"#),
            &[&store, &cid, &start, &fresh],
        )
        .await?;
    }
    let n = fresh.len();
    let mut result = Map::new();
    result.insert("collectionId".into(), json!(cid.to_string()));
    result.insert("added".into(), json!(n));
    let fresh_json: Vec<String> = fresh.iter().map(|i| i.to_string()).collect();
    Ok(Executed {
        message: format!("{n} products added to {title}"),
        href: Some(format!("/products/collections/{cid}")),
        result,
        undo: if n > 0 { Some(json!({ "mode": "add", "collectionId": cid.to_string(), "productIds": fresh_json })) } else { None },
    })
}

pub(super) async fn collection_undo(ctx: &Ctx<'_>, undo: &Value) -> AR<String> {
    let cid: Uuid = s(undo, "collectionId").and_then(|x| x.parse().ok()).ok_or_else(|| fallback("stored undo collectionId"))?;
    if s(undo, "mode") == Some("create") {
        let row = query_opt_c(ctx, r#"update "collection" set "status" = 'draft', "updated_at" = $1 where "collection"."id" = $2 returning "title""#, &[&now_ms(), &cid]).await?;
        let Some(r) = row else { return Err(problem("That collection no longer exists.")) };
        return Ok(format!("Collection {} hidden (set to draft)", r.get::<_, String>(0)));
    }
    let ids = uuids(undo, "productIds")?;
    let removed = query_c(ctx, r#"delete from "collection_product" where ("collection_product"."collection_id" = $1 and "collection_product"."product_id" = any($2)) returning "id""#, &[&cid, &ids]).await?;
    Ok(format!("{} products taken back out of the collection", removed.len()))
}

// ---- proposeOrderNote -----------------------------------------------------------------------------

const REPLY_PREFIX: &str = "Reply draft (not sent):";

pub(super) fn order_note_edit_fields(raw: &Value) -> Vec<Value> {
    vec![edit("text", "textarea", raw.get("text"))]
}

pub(super) async fn order_note_propose(ctx: &Ctx<'_>, raw: &Value) -> AR<Proposal> {
    let number = raw.get("order").and_then(Value::as_i64).ok_or_else(|| fallback("order number not a whole number"))?;
    // `order.number` is an int4: a bigger number makes Postgres refuse the query in TS.
    let n32 = i32::try_from(number).map_err(|_| fallback("order number beyond int4 (TS: database error)"))?;
    let found = query_opt_c(ctx, r#"select "id", "number" from "order" where "order"."number" = $1"#, &[&n32]).await?;
    let Some(o) = found else { return Err(problem(format!("No order #{number} in this store."))) };
    let (oid, num): (Uuid, i32) = (o.get(0), o.get(1));
    let reply = s(raw, "kind") == Some("reply");
    let text = js_trim(s(raw, "text").unwrap_or(""));
    let body = if reply { format!("{REPLY_PREFIX}\n{text}") } else { text.to_string() };
    let what = if reply { "reply draft" } else { "note" };
    Ok(Proposal {
        summary: format!("Add a {what} to order #{num}"),
        resolved: json!({ "orderId": oid.to_string(), "number": num, "body": body, "kind": if reply { "reply" } else { "note" } }),
        preview: json!({
            "title": if reply { format!("Draft reply to order #{num}") } else { format!("Note on order #{num}") },
            "lines": [line("Order", format!("#{num}"))],
            "rows": [row(if reply { "Reply draft" } else { "Note" }, "", text)],
            "more": 0,
            "count": 1,
            "undoable": false,
            "notes": ["Saved on the order timeline only. Nothing is sent to the customer."],
        }),
    })
}

pub(super) async fn order_note_execute(ctx: &Ctx<'_>, env: &Env, resolved: &Value) -> AR<Executed> {
    let oid: Uuid = s(resolved, "orderId").and_then(|x| x.parse().ok()).ok_or_else(|| fallback("stored orderId"))?;
    let body = s(resolved, "body").unwrap_or("").to_string();
    let number = resolved.get("number").cloned().unwrap_or(Value::Null);
    // `addOrderNote`: the order must be this store's.
    if query_opt_c(ctx, r#"select "id" from "order" where "order"."id" = $1"#, &[&oid]).await?.is_none() {
        return Err(problem("That order no longer exists."));
    }
    let note = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning "id""#),
        &[&ctx.scope.member.store_id, &oid, &body, &env.email],
    )
    .await?;
    let note_id: Uuid = note.get(0);
    let reply = s(resolved, "kind") == Some("reply");
    let mut result = Map::new();
    result.insert("orderId".into(), json!(oid.to_string()));
    result.insert("noteId".into(), json!(note_id.to_string()));
    let shown = match &number {
        Value::Number(n) => super::askai_kit::js_num_text(n),
        other => other.as_str().unwrap_or("").to_string(),
    };
    Ok(Executed {
        message: format!("{} added to order #{shown}", if reply { "Reply draft" } else { "Note" }),
        href: Some(format!("/orders/{oid}")),
        result,
        undo: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_and_numbers() {
        assert_eq!(rupees(199900), "₹1,999");
        assert_eq!(rupees(9950), "₹99.50");
        assert_eq!(rupees(12345678), "₹1,23,456.78");
        assert_eq!(js_num(5.0), "5");
        assert_eq!(js_num(-10.0), "-10");
        assert_eq!(js_num(2.5), "2.5");
        assert_eq!(js_num(0.1 + 0.2), "0.30000000000000004");
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(listed(&["a".into(), "b".into(), "c".into(), "d".into()], 3), "a, b, c and 1 more");
    }

    #[test]
    fn days() {
        let Ok(Some(Day::At(t))) = day_of(Some("2026-02-30")) else { panic!() };
        assert_eq!(crate::rpc::iso(&t), "2026-03-01T18:30:00.000Z");
        assert!(matches!(day_of(Some("2026-13-01")), Ok(Some(Day::Bad))));
        assert!(matches!(day_of(Some("2026-1-01")), Err(ActErr::Problem(_))));
        assert!(matches!(day_of(Some("")), Ok(None)));
    }

    #[test]
    fn rich_text() {
        let d = description_from_text("Hello\nworld\n\n- one\n•  two\n \n\nlast");
        let kids = d["root"]["children"].as_array().unwrap();
        assert_eq!(kids.len(), 3);
        assert_eq!(kids[0]["children"][0]["text"], "Hello world");
        assert_eq!(kids[1]["type"], "list");
        assert_eq!(kids[1]["children"][1]["children"][0]["text"], "two");
        assert_eq!(description_text(&d), "Hello world\n- one\n- two\nlast");
        assert_eq!(split_blank_lines("a\n \t\nb\nc"), vec!["a", "b\nc"]);
    }
}
