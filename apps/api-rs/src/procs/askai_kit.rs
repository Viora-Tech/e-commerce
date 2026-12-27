//! Ask AI (the admin's AI bar, `ai.assistant`) shared pieces, used by `askai.rs` (the stream and
//! the tool loop), `askai_reads*.rs` (read tools) and `askai_actions.rs` (proposals, approvals):
//!
//! - `ToolEnv`: what every tool runs with (TS `ToolEnv` + the assistant's `Taint`). Only stores
//!   on INR and `Asia/Kolkata` reach the tools: any other store hands the whole call back before
//!   the first byte (`askai.rs`), so the formatting here is the en-IN / India-time one.
//! - Formatting the TS tools share: `money` (store-tools.ts, `formatMoney(.., { whole: true })`),
//!   `num` (answer-words.ts, `toLocaleString('en-IN')`), `day` / `day_with_year` / `day_key`
//!   (`formatInZone` / `dayKey` in India time), `guard` / `safe_title` (`guardData` + taint).
//! - `answer_table` / `detach_table` / `call_inputs` (answer-table.ts).
use crate::rpc::Out;
use chrono::{DateTime, Datelike, Duration, Utc};
use serde_json::{json, Map, Value};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

/// TS `ToolEnv` (`env.store`, `env.now`, `env.taint`) plus who asks.
pub struct ToolEnv {
    pub store_id: uuid::Uuid,
    pub user_id: String,
    pub email: String,
    pub store_name: String,
    pub store_slug: String,
    /// Always "INR" here (other currencies hand back before streaming).
    pub currency: String,
    /// Always "Asia/Kolkata" here (other time zones hand back before streaming).
    pub timezone: String,
    /// `taint.flagged`: store text that read like instructions was hidden this turn.
    pub flagged: AtomicBool,
    /// `taint.proposals`: proposals made this turn.
    pub proposals: AtomicU32,
    /// `taint.proposals` as each call of the step sees it: TS runs a step's calls at once, so
    /// every call checks the count from before the step (a TS race; Rust copies it).
    pub step_base: AtomicU32,
    /// `context.scope.can(INBOX_READ)` (storeSearch's past replies).
    pub read_inbox: bool,
    /// `context.scope.can(CUSTOMERS_READ)` (analyticsQuery customer names).
    pub read_customers: bool,
}

impl ToolEnv {
    /// `env.now()`: a fresh clock read per call, like `() => new Date()`.
    pub fn now(&self) -> DateTime<Utc> {
        Utc::now()
    }
    pub fn flag(&self) {
        self.flagged.store(true, Ordering::Relaxed);
    }
    pub fn is_flagged(&self) -> bool {
        self.flagged.load(Ordering::Relaxed)
    }
}

/// A tool step's failure: `Problem` is TS's `ProposalProblem` (a message for the model or the
/// merchant); `Out` is anything else (a database error, a hand-back the caller must handle).
#[derive(Debug)]
pub enum ActErr {
    Problem(String),
    Out(Out),
}

impl std::fmt::Debug for Out {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Out::Ok(_) => write!(f, "Ok"),
            Out::Err(e) => write!(f, "Err({} {})", e.code, e.message),
            Out::Fallback(r) => write!(f, "Fallback({r})"),
        }
    }
}

impl From<Out> for ActErr {
    fn from(o: Out) -> Self {
        ActErr::Out(o)
    }
}

pub fn problem(msg: impl Into<String>) -> ActErr {
    ActErr::Problem(msg.into())
}

// ---- text guard ---------------------------------------------------------------------------------

/// `guardData(text, max).text`, flagging the turn when the text read like instructions. A cut
/// that would split an emoji (TS keeps a lone surrogate, which JSON writes as `\udXXX`) keeps the
/// whole emoji here instead: the one known difference, noted in the handoff.
pub fn guard(env: &ToolEnv, raw: &str, max: usize) -> String {
    let text = match super::ai_client::guard_data(raw, max) {
        Some(t) => t,
        // Emoji at the cut: cut one UTF-16 unit later (keeps the pair whole).
        None => super::ai_client::guard_data(raw, max + 1).unwrap_or_default(),
    };
    if text == super::ai_client::HIDDEN_DATA {
        env.flag();
    }
    text
}

/// `safeTitle(env, title)`: `guardData(title, 120)`.
pub fn safe_title(env: &ToolEnv, title: &str) -> String {
    guard(env, title, 120)
}

// ---- numbers and money ----------------------------------------------------------------------------

/// `n.toLocaleString('en-IN')` for a whole number: 1,23,456 (negative: -1,23,456).
pub fn num(n: i64) -> String {
    let neg = n < 0;
    let s = n.unsigned_abs().to_string();
    let out = group_en_in(&s);
    if neg {
        format!("-{out}")
    } else {
        out
    }
}

/// Indian grouping of a digit string: last three, then pairs.
pub fn group_en_in(digits: &str) -> String {
    let len = digits.len();
    if len <= 3 {
        return digits.to_string();
    }
    let (head, tail) = digits.split_at(len - 3);
    let mut parts: Vec<String> = Vec::new();
    let mut h = head.to_string();
    while h.len() > 2 {
        let cut = h.len() - 2;
        parts.insert(0, h[cut..].to_string());
        h.truncate(cut);
    }
    if !h.is_empty() {
        parts.insert(0, h);
    }
    format!("{},{}", parts.join(","), tail)
}

/// `n.toLocaleString('en-IN')` for any JS number (up to 3 decimals, like Intl's default).
pub fn num_f(n: f64) -> String {
    if !n.is_finite() {
        return if n.is_nan() { "NaN".into() } else if n > 0.0 { "∞".into() } else { "-∞".into() };
    }
    let r = (n.abs() * 1000.0).round() / 1000.0;
    let whole = r.trunc();
    let mut frac = format!("{:.3}", r - whole);
    // "0.120" → "12" after the dot, trailing zeros dropped.
    frac = frac.trim_start_matches('0').trim_start_matches('.').trim_end_matches('0').to_string();
    let int = group_en_in(&format!("{whole:.0}"));
    let sign = if n < 0.0 && (whole != 0.0 || !frac.is_empty()) { "-" } else { "" };
    if frac.is_empty() {
        format!("{sign}{int}")
    } else {
        format!("{sign}{int}.{frac}")
    }
}

/// `formatMoney(minor, 'INR', { whole: true })`: ₹2,37,948 (`Math.round` of the rupees; -₹5).
pub fn money(minor: i64) -> String {
    // Math.round(major): halves go up (towards +∞), as JS does.
    let major = (minor as f64 / 100.0 + 0.5).floor() as i64;
    let major = if major == 0 { 0 } else { major };
    if major < 0 {
        format!("-₹{}", group_en_in(&major.unsigned_abs().to_string()))
    } else {
        format!("₹{}", group_en_in(&major.to_string()))
    }
}

/// `money` for a JS number that may not be whole (a sum read as numeric).
pub fn money_f(minor: f64) -> String {
    let major = (minor / 100.0 + 0.5).floor();
    if major < 0.0 {
        format!("-₹{}", group_en_in(&format!("{:.0}", -major)))
    } else {
        format!("₹{}", group_en_in(&format!("{major:.0}")))
    }
}

// ---- dates (India time) ---------------------------------------------------------------------------

pub const IST_MIN: i64 = 330;

pub fn ist(at: DateTime<Utc>) -> chrono::NaiveDateTime {
    (at + Duration::minutes(IST_MIN)).naive_utc()
}

/// en-IN short month names (Intl writes "Sept").
pub const SHORT_MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
pub const LONG_MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
pub const WEEKDAYS: [&str; 7] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/// `formatInZone(at, { day: 'numeric', month: 'short' })`: "5 Dec".
pub fn day(at: DateTime<Utc>) -> String {
    let d = ist(at);
    format!("{} {}", d.day(), SHORT_MONTHS[d.month0() as usize])
}

/// `formatInZone(at, { day: 'numeric', month: 'short', year: 'numeric' })`: "5 Dec 2026".
pub fn day_with_year(at: DateTime<Utc>) -> String {
    let d = ist(at);
    format!("{} {} {}", d.day(), SHORT_MONTHS[d.month0() as usize], d.year())
}

/// `dayKey(at, 'Asia/Kolkata')`: YYYY-MM-DD.
pub fn day_key(at: DateTime<Utc>) -> String {
    ist(at).format("%Y-%m-%d").to_string()
}

/// The assistant's "Today is ..." (`{ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }`).
pub fn today_long(at: DateTime<Utc>) -> String {
    let d = ist(at);
    format!("{}, {} {} {}", WEEKDAYS[d.weekday().num_days_from_monday() as usize], d.day(), LONG_MONTHS[d.month0() as usize], d.year())
}

// ---- answer tables (answer-table.ts) -----------------------------------------------------------

pub const TABLE_ROWS: usize = 62;
pub const TABLE_COLUMNS: usize = 8;
pub const TABLE_TEXT: usize = 200;

/// `clip(text)`: at most 200 UTF-16 units, the last one an ellipsis.
fn clip(text: &str) -> String {
    if super::ai_client::u16len(text) > TABLE_TEXT {
        let head = super::ai_client::u16slice(text, TABLE_TEXT - 1).unwrap_or_else(|| text.chars().take(TABLE_TEXT - 1).collect());
        format!("{head}…")
    } else {
        text.to_string()
    }
}

/// One cell: a string, a JS number, or null.
#[derive(Clone, Debug)]
pub enum Cell {
    S(String),
    N(f64),
    Null,
}

impl From<&str> for Cell {
    fn from(s: &str) -> Cell {
        Cell::S(s.to_string())
    }
}
impl From<String> for Cell {
    fn from(s: String) -> Cell {
        Cell::S(s)
    }
}
impl From<i64> for Cell {
    fn from(n: i64) -> Cell {
        Cell::N(n as f64)
    }
}
impl From<f64> for Cell {
    fn from(n: f64) -> Cell {
        Cell::N(n)
    }
}

/// A JS number as JSON.stringify writes it.
pub fn js_number(n: f64) -> Value {
    if n.is_finite() && n.fract() == 0.0 && n.abs() < 9.0e15 {
        json!(n as i64)
    } else if n.is_finite() {
        json!(n)
    } else {
        Value::Null
    }
}

/// `answerTable(...)`: columns (id, kind), rows (key + values in column order), optional chart
/// (kept only when both its columns are in the table), query and range.
pub fn answer_table(
    columns: &[(&str, &str)],
    rows: Vec<(Option<String>, Vec<(&str, Cell)>)>,
    chart: Option<(&str, &str, &str)>,
    query: Option<String>,
    range: Option<(String, String)>,
) -> Value {
    let cols: Vec<(&str, &str)> = columns.iter().take(TABLE_COLUMNS).cloned().collect();
    let rows: Vec<Value> = rows
        .into_iter()
        .take(TABLE_ROWS)
        .enumerate()
        .map(|(i, (key, values))| {
            let mut m = Map::new();
            for (id, _) in &cols {
                let v = values.iter().find(|(k, _)| k == id).map(|(_, c)| c.clone()).unwrap_or(Cell::Null);
                m.insert(
                    id.to_string(),
                    match v {
                        Cell::S(s) => Value::String(clip(&s)),
                        Cell::N(n) => js_number(n),
                        Cell::Null => Value::Null,
                    },
                );
            }
            json!({ "key": key.unwrap_or_else(|| i.to_string()), "values": Value::Object(m) })
        })
        .collect();
    let chart = chart.filter(|(_, x, y)| cols.iter().any(|(id, _)| id == x) && cols.iter().any(|(id, _)| id == y));
    json!({
        "columns": cols.iter().map(|(id, kind)| json!({ "id": id, "kind": kind })).collect::<Vec<_>>(),
        "rows": rows,
        "chart": chart.map(|(kind, x, y)| json!({ "kind": kind, "x": x, "y": y })),
        "query": query,
        "range": range.map(|(from, to)| json!({ "from": from, "to": to })),
    })
}

pub const TABLE_SHOWN: &str = "The merchant sees these numbers as a table under your answer. Do not list every row again.";

/// `detachTable(output, ref)`: what the model reads, and the table kept for the admin.
pub fn detach_table(output: Value, reference: &str) -> (Value, Option<Value>) {
    match output {
        Value::Object(mut m) => {
            let table = m.shift_remove("table");
            let valid = table.filter(|t| t.get("columns").is_some_and(Value::is_array) && t.get("rows").is_some_and(Value::is_array));
            if valid.is_some() {
                m.insert("table".into(), json!(TABLE_SHOWN));
            }
            m.insert("ref".into(), json!(reference));
            (Value::Object(m), valid)
        }
        other => (json!({ "result": other, "ref": reference }), None),
    }
}

/// `callInputs(input)`: numbers and booleans as text, non-blank strings trimmed (a `query` to
/// 4000 UTF-16 units, others to 100).
pub fn call_inputs(input: Option<&Value>) -> Value {
    let Some(Value::Object(m)) = input else { return json!([]) };
    let mut out = Vec::new();
    for (k, v) in m {
        match v {
            Value::Number(n) => out.push(json!({ "key": k, "value": js_num_text(n) })),
            Value::Bool(b) => out.push(json!({ "key": k, "value": b.to_string() })),
            Value::String(s) => {
                let t = super::ai_client::js_trim(s);
                if !t.is_empty() {
                    let max = if k == "query" { 4000 } else { 100 };
                    let cut = super::ai_client::u16slice(t, max).unwrap_or_else(|| t.chars().take(max).collect());
                    out.push(json!({ "key": k, "value": cut }));
                }
            }
            _ => {}
        }
    }
    Value::Array(out)
}

/// `String(n)` for a JSON number.
pub fn js_num_text(n: &serde_json::Number) -> String {
    if let Some(i) = n.as_i64() {
        return i.to_string();
    }
    let f = n.as_f64().unwrap_or(0.0);
    if f.fract() == 0.0 && f.abs() < 1e21 {
        format!("{f:.0}")
    } else {
        // serde's shortest round-trip form matches JS for ordinary values.
        let s = f.to_string();
        s
    }
}

/// A fact `{ label, value }`.
pub fn fact(label: impl Into<String>, value: impl Into<String>) -> Value {
    json!({ "label": label.into(), "value": value.into() })
}
