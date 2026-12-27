//! `analytics.query` (`runCustomQuery`): the custom analytics query language, ported once
//! (core `analytics-query/{tokenize,condition,parse,period}.ts` and the server's
//! `analytics-query{,-sql}.service.ts`). Every field's SQL comes from TS itself:
//! `consts/analytics_query.json`, written by
//!   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/consts.ts ./src/services/analytics-query-sql --eval "$(cat ../../apps/api-rs/tools/aq_eval.js)" analytics_query
//! A merchant's text only reaches SQL as a bound parameter, as in TS. Anything JS would read or
//! print differently (non-ASCII words or spaces, hex numbers, dates JS rolls over, numbers JS
//! prints with an exponent) hands back.
use super::order_where::Sql;
use super::{query_c, In, R};
use crate::rpc::{Out, V};
use crate::{konst, Ctx};
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use tokio_postgres::types::Type;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

const DAY_MS: i64 = 86_400_000;
const LIMIT_MAX: i64 = 1000;
const LIMIT_DEFAULT: i64 = 100;
const RANGE_MAX_YEARS: i64 = 20;
const GROUP_MAX: usize = 3;
const QUERY_MAX: usize = 4000;
const COND_COMPARISONS: usize = 20;
const COND_IN_VALUES: usize = 50;
const COND_DEPTH: usize = 8;
const COND_TEXT: usize = 200;
const LISTED_DAYS_MAX: i64 = 400;

const TABLES: &[&str] = &["sales", "products", "refunds"];
const COMPARE_OPTIONS: &[&str] = &["previous_period", "previous_year"];
const TIME_WORDS: &[&str] = &["today", "yesterday"];
const PERIODS: &[&str] = &[
    "today", "yesterday", "this_week", "last_week", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year", "this_financial_year", "last_financial_year", "all_time",
];
const CLAUSES: &[&str] = &["WHERE", "GROUP", "HAVING", "SINCE", "UNTIL", "DURING", "COMPARE", "ORDER", "LIMIT"];
/// First words of `QUERY_KEYWORDS` (`CLAUSE_STARTS`), in order.
const CLAUSE_STARTS: &[&str] = &["FROM", "SHOW", "WHERE", "GROUP", "HAVING", "SINCE", "UNTIL", "DURING", "COMPARE", "ORDER", "LIMIT"];
/// First words of `CONDITION_WORDS`.
const CONDITION_FIRST: &[&str] = &["AND", "OR", "NOT", "IN", "CONTAINS", "STARTS", "ENDS"];

// ---------------------------------------------------------------- errors

enum PErr {
    Problem(usize, String, Option<String>),
    Hand(String),
}
type PR<T> = Result<T, PErr>;

fn fail<T>(line: usize, message: impl Into<String>, suggestion: Option<String>) -> PR<T> {
    Err(PErr::Problem(line, message.into(), suggestion))
}
fn hb<T>(why: &str) -> PR<T> {
    Err(PErr::Hand(why.into()))
}

// ---------------------------------------------------------------- tokens

#[derive(Clone, Copy, PartialEq)]
enum K {
    Word,
    Str,
    Punct,
    Op,
}

#[derive(Clone)]
struct Tok {
    text: String,
    upper: String,
    line: usize,
    kind: K,
    open: bool,
}

/// JS `\s` for ASCII (non-ASCII spaces hand back before this is asked).
fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\x0b' | '\x0c' | '\r' | ' ')
}
fn stop(c: char) -> bool {
    js_space(c) || matches!(c, ',' | '(' | ')' | '\'' | '"' | '=' | '<' | '>' | '!')
}

fn tokenize(source: &str) -> PR<Vec<Tok>> {
    if source.chars().any(|c| (!c.is_ascii() && c.is_whitespace()) || c == '\u{feff}' || c == '\u{85}') {
        return hb("non-ASCII space in the query");
    }
    let mut out = Vec::new();
    for (index, line) in source.split('\n').enumerate() {
        let line_no = index + 1;
        let ch: Vec<char> = line.chars().collect();
        let mut i = 0;
        while i < ch.len() {
            let c = ch[i];
            if js_space(c) {
                i += 1;
                continue;
            }
            if c == '-' && ch.get(i + 1) == Some(&'-') {
                break;
            }
            if c == '\'' || c == '"' {
                let mut text = String::new();
                let mut j = i + 1;
                let mut open = true;
                while j < ch.len() {
                    if ch[j] == c {
                        if ch.get(j + 1) == Some(&c) {
                            text.push(c);
                            j += 2;
                            continue;
                        }
                        open = false;
                        j += 1;
                        break;
                    }
                    text.push(ch[j]);
                    j += 1;
                }
                out.push(Tok { text, upper: String::new(), line: line_no, kind: K::Str, open });
                i = j;
                continue;
            }
            if matches!(c, '(' | ')' | ',') {
                out.push(Tok { text: c.to_string(), upper: c.to_string(), line: line_no, kind: K::Punct, open: false });
                i += 1;
                continue;
            }
            let rest: String = ch[i..ch.len().min(i + 2)].iter().collect();
            let op = ["!=", "<>", "<=", ">=", "=", "<", ">"].into_iter().find(|o| rest.starts_with(o));
            if let Some(op) = op {
                out.push(Tok { text: if op == "<>" { "!=".into() } else { op.into() }, upper: op.into(), line: line_no, kind: K::Op, open: false });
                i += op.chars().count();
                continue;
            }
            let mut end = i + 1;
            while end < ch.len() && !stop(ch[end]) {
                end += 1;
            }
            let text: String = ch[i..end].iter().collect();
            if !text.is_ascii() {
                return hb("non-ASCII word outside quotes");
            }
            out.push(Tok { upper: text.to_ascii_uppercase(), text, line: line_no, kind: K::Word, open: false });
            i = end;
        }
    }
    Ok(out)
}

/// `closest`: the option within a typo's distance (ASCII words only; others hand back).
fn closest(word: &str, options: &[&str]) -> PR<Option<String>> {
    if !word.is_ascii() {
        return hb("non-ASCII word in a suggestion");
    }
    let a: Vec<u8> = word.to_ascii_lowercase().into_bytes();
    let mut best: Option<&str> = None;
    let mut best_d = usize::MAX;
    for o in options {
        let b: Vec<u8> = o.to_ascii_lowercase().into_bytes();
        let mut row: Vec<usize> = (0..=b.len()).collect();
        for i in 1..=a.len() {
            let mut prev = row[0];
            row[0] = i;
            for j in 1..=b.len() {
                let cur = row[j];
                row[j] = (cur + 1).min(row[j - 1] + 1).min(prev + if a[i - 1] == b[j - 1] { 0 } else { 1 });
                prev = cur;
            }
        }
        let d = row[b.len()];
        if d < best_d {
            best = Some(o);
            best_d = d;
        }
    }
    Ok(best.filter(|_| best_d <= 2.max(word.len() / 3)).map(str::to_string))
}

struct Cursor {
    toks: Vec<Tok>,
    i: usize,
}

impl Cursor {
    fn peek(&self, ahead: usize) -> Option<&Tok> {
        self.toks.get(self.i + ahead)
    }
    fn last_line(&self) -> usize {
        self.toks.last().map_or(1, |t| t.line)
    }
    fn line(&self) -> usize {
        self.peek(0).map_or(self.last_line(), |t| t.line)
    }
    fn next(&mut self, what: &str) -> PR<Tok> {
        let t = self.toks.get(self.i).cloned();
        self.i += 1;
        match t {
            Some(t) => Ok(t),
            None => fail(self.last_line(), format!("Expected {what} at the end of the query."), None),
        }
    }
    fn keyword(&mut self, word: &str) -> bool {
        let parts: Vec<&str> = word.split(' ').collect();
        for (n, p) in parts.iter().enumerate() {
            match self.peek(n) {
                Some(t) if t.kind == K::Word && t.upper == *p => {}
                _ => return false,
            }
        }
        self.i += parts.len();
        true
    }
    fn symbol(&mut self, text: &str) -> bool {
        match self.peek(0) {
            Some(t) if (t.kind == K::Punct || t.kind == K::Op) && t.text == text => {
                self.i += 1;
                true
            }
            _ => false,
        }
    }
}

// ---------------------------------------------------------------- schema

struct Field {
    name: String,
    ftype: String,
    metric: bool,
    filter_only: bool,
    values: Option<Vec<String>>,
}

fn fields(table: &str) -> Vec<Field> {
    konst!("analytics_query")["fields"][table]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| Field {
            name: f["name"].as_str().unwrap_or("").into(),
            ftype: f["type"].as_str().unwrap_or("").into(),
            metric: f["role"] == "metric",
            filter_only: f["filterOnly"] == true,
            values: f["values"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()),
        })
        .collect()
}

fn field<'a>(fs: &'a [Field], name: &str) -> Option<&'a Field> {
    fs.iter().find(|f| f.name == name)
}

// ---------------------------------------------------------------- numbers

/// JS `Number(text)`; None for NaN. Hex, octal and binary literals hand back.
fn js_number(text: &str) -> PR<Option<f64>> {
    if text.chars().any(|c| !c.is_ascii() && (c.is_whitespace() || c == '\u{feff}')) {
        return hb("non-ASCII space in a number");
    }
    let t = text.trim_matches(js_space);
    if t.is_empty() {
        return Ok(Some(0.0));
    }
    let body = t.trim_start_matches(['+', '-']);
    if body.len() + 1 < t.len() {
        return Ok(None);
    }
    if body == "Infinity" {
        return Ok(Some(if t.starts_with('-') { f64::NEG_INFINITY } else { f64::INFINITY }));
    }
    if t.len() > 1 && (t.starts_with("0x") || t.starts_with("0X") || t.starts_with("0o") || t.starts_with("0O") || t.starts_with("0b") || t.starts_with("0B")) {
        return hb("hex/octal/binary number");
    }
    let re = regex::Regex::new(r"^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$").expect("number");
    if !re.is_match(t) {
        return Ok(None);
    }
    Ok(t.parse::<f64>().ok())
}

/// JS `String(n)`; hands back where JS would use an exponent.
fn js_num_str(n: f64) -> PR<String> {
    if n == 0.0 {
        return Ok("0".into());
    }
    if !n.is_finite() || n.abs() < 1e-6 || n.abs() >= 1e21 {
        return hb("number JS prints with an exponent");
    }
    Ok(format!("{n}"))
}

/// `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

// ---------------------------------------------------------------- conditions

#[derive(Clone)]
enum Val {
    S(String),
    N(f64),
}

enum Cond {
    And(Vec<Cond>),
    Or(Vec<Cond>),
    Not(Box<Cond>),
    Cmp { field: String, op: &'static str, values: Vec<Val> },
}

struct CState<'a> {
    c: &'a mut Cursor,
    fs: &'a [Field],
    where_mode: bool,
    comparisons: usize,
}

fn field_names(fs: &[Field], where_mode: bool) -> Vec<&str> {
    fs.iter().filter(|f| if where_mode { !f.metric } else { f.metric }).map(|f| f.name.as_str()).collect()
}

fn read_field(s: &mut CState) -> PR<String> {
    let t = s.c.next(if s.where_mode { "a field to filter on" } else { "a number to filter on" })?;
    if !t.text.is_ascii() {
        return hb("non-ASCII field");
    }
    let name = t.text.to_ascii_lowercase();
    let f = if t.kind == K::Word { field(s.fs, &name) } else { None };
    let Some(f) = f else {
        let hint = if t.kind == K::Str { " Quotes go around the value, not the field." } else { "" };
        return fail(t.line, format!("Unknown field “{}”.{hint}", t.text), closest(&t.text, &field_names(s.fs, s.where_mode))?);
    };
    if s.where_mode && f.metric {
        return fail(t.line, format!("“{name}” is a number added up over rows; filter it with HAVING, e.g. HAVING {name} > 10."), None);
    }
    if !s.where_mode && !f.metric {
        let first = field_names(s.fs, false).first().copied().unwrap_or("").to_string();
        return fail(t.line, format!("HAVING filters numbers like {first}; put “{name}” in WHERE."), None);
    }
    Ok(name)
}

fn read_value(s: &mut CState) -> PR<Val> {
    let t = s.c.next("a value")?;
    if t.kind == K::Str && t.open {
        return fail(t.line, "Close the quote around the value.", None);
    }
    if !s.where_mode {
        let n = js_number(&t.text)?;
        match n {
            Some(n) if t.kind == K::Word && n.is_finite() => return Ok(Val::N(n)),
            _ => return fail(t.line, "HAVING compares with a number, e.g. > 10 (money in rupees).", None),
        }
    }
    if t.kind == K::Str {
        if t.text.encode_utf16().count() > COND_TEXT {
            return fail(t.line, format!("Keep a value under {COND_TEXT} characters."), None);
        }
        return Ok(Val::S(t.text));
    }
    let re = regex::Regex::new(r"^-?[0-9]+(\.[0-9]+)?$|^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$").expect("value");
    if t.kind == K::Word && re.is_match(&t.text) {
        return Ok(Val::S(t.text));
    }
    fail(t.line, format!("Put text in quotes, e.g. '{}'.", t.text), None)
}

fn read_operator(s: &mut CState, field: &str) -> PR<(&'static str, bool)> {
    let negate = s.c.keyword("NOT");
    if s.c.keyword("IN") {
        return Ok(("in", negate));
    }
    if s.c.keyword("CONTAINS") {
        return Ok(("contains", negate));
    }
    if s.c.keyword("STARTS WITH") {
        return Ok(("starts_with", negate));
    }
    if s.c.keyword("ENDS WITH") {
        return Ok(("ends_with", negate));
    }
    if let Some(t) = s.c.peek(0) {
        if !negate && t.kind == K::Op {
            let op = match t.text.as_str() {
                "=" => "=",
                "!=" => "!=",
                "<" => "<",
                "<=" => "<=",
                ">" => ">",
                _ => ">=",
            };
            s.c.i += 1;
            return Ok((op, false));
        }
    }
    let line = s.c.peek(0).map_or(s.c.line(), |t| t.line);
    if s.where_mode {
        fail(line, format!("After {field} use =, !=, <, >, IN (…), CONTAINS, STARTS WITH or ENDS WITH."), None)
    } else {
        fail(line, format!("After {field} use =, !=, <, <=, > or >= and a number."), None)
    }
}

fn check_known(s: &mut CState, field_name: &str, op: &str, values: &[Val]) -> PR<()> {
    let Some(known) = field(s.fs, field_name).and_then(|f| f.values.clone()) else { return Ok(()) };
    if !["=", "!=", "in"].contains(&op) {
        return Ok(());
    }
    let mut unknown = None;
    for v in values {
        let t = match v {
            Val::S(x) => x.clone(),
            Val::N(n) => js_num_str(*n)?,
        };
        if !t.is_ascii() {
            return hb("non-ASCII status value");
        }
        let l = t.to_ascii_lowercase();
        if !known.contains(&l) {
            unknown = Some(l);
            break;
        }
    }
    let Some(u) = unknown else { return Ok(()) };
    let cancelled = if u.starts_with("cancel") { " Cancelled orders are not a status here: FROM sales SHOW cancelled_orders, cancelled_sales or cancel_rate." } else { "" };
    let ks: Vec<&str> = known.iter().map(String::as_str).collect();
    let hint = if cancelled.is_empty() { closest(&u, &ks)? } else { None };
    fail(s.c.line(), format!("{field_name} is never “{u}”; it is one of {}.{cancelled}", known.join(", ")), hint)
}

const ORDERED: &[&str] = &["<", "<=", ">", ">="];

fn comparison(s: &mut CState) -> PR<Cond> {
    let field_name = read_field(s)?;
    let (op, negate) = read_operator(s, &field_name)?;
    if !s.where_mode && !(op == "=" || op == "!=" || ORDERED.contains(&op)) {
        return fail(s.c.line(), "HAVING compares numbers with =, !=, <, <=, > or >=.", None);
    }
    s.comparisons += 1;
    if s.comparisons > COND_COMPARISONS {
        return fail(s.c.line(), format!("Use at most {COND_COMPARISONS} comparisons."), None);
    }
    let mut values = Vec::new();
    if op == "in" {
        if !s.c.symbol("(") {
            return fail(s.c.line(), "IN takes a list in brackets, e.g. IN ('MH', 'KA').", None);
        }
        loop {
            values.push(read_value(s)?);
            if values.len() > COND_IN_VALUES {
                return fail(s.c.line(), format!("IN takes at most {COND_IN_VALUES} values."), None);
            }
            if s.c.symbol(",") {
                continue;
            }
            if s.c.symbol(")") {
                break;
            }
            return fail(s.c.line(), "Close the IN list with ).", None);
        }
    } else {
        let v = read_value(s)?;
        if op != "=" && op != "!=" && matches!(&v, Val::S(x) if x.is_empty()) {
            return fail(s.c.line(), "Give some text to compare with.", None);
        }
        values.push(v);
    }
    check_known(s, &field_name, op, &values)?;
    let node = Cond::Cmp { field: field_name, op, values };
    Ok(if negate { Cond::Not(Box::new(node)) } else { node })
}

fn primary(s: &mut CState, depth: usize) -> PR<Cond> {
    if depth > COND_DEPTH {
        return fail(s.c.line(), "Too many brackets inside each other.", None);
    }
    if s.c.keyword("NOT") {
        return Ok(Cond::Not(Box::new(primary(s, depth + 1)?)));
    }
    if s.c.symbol("(") {
        let inner = or_expr(s, depth + 1)?;
        if !s.c.symbol(")") {
            return fail(s.c.line(), "Close the bracket with ).", None);
        }
        return Ok(inner);
    }
    comparison(s)
}

fn joined(and: bool, items: Vec<Cond>) -> Cond {
    let mut flat = Vec::new();
    for i in items {
        match (and, i) {
            (true, Cond::And(xs)) | (false, Cond::Or(xs)) => flat.extend(xs),
            (_, x) => flat.push(x),
        }
    }
    if flat.len() == 1 {
        return flat.pop().expect("one");
    }
    if and {
        Cond::And(flat)
    } else {
        Cond::Or(flat)
    }
}

fn and_expr(s: &mut CState, depth: usize) -> PR<Cond> {
    let mut items = vec![primary(s, depth)?];
    while s.c.keyword("AND") {
        items.push(primary(s, depth)?);
    }
    Ok(joined(true, items))
}

fn or_expr(s: &mut CState, depth: usize) -> PR<Cond> {
    let mut items = vec![and_expr(s, depth)?];
    while s.c.keyword("OR") {
        items.push(and_expr(s, depth)?);
    }
    Ok(joined(false, items))
}

fn parse_condition(c: &mut Cursor, fs: &[Field], where_mode: bool) -> PR<Cond> {
    let mut s = CState { c, fs, where_mode, comparisons: 0 };
    let out = or_expr(&mut s, 0)?;
    if let Some(t) = s.c.peek(0).cloned() {
        if !(t.kind == K::Word && CLAUSE_STARTS.contains(&t.upper.as_str())) {
            let mut words: Vec<&str> = CONDITION_FIRST.to_vec();
            words.extend_from_slice(CLAUSE_STARTS);
            let hint = if t.kind == K::Word { closest(&t.text, &words)? } else { None };
            return fail(t.line, format!("Unexpected “{}”. Join conditions with AND or OR.", t.text), hint);
        }
    }
    Ok(out)
}

fn condition_fields(c: Option<&Cond>, out: &mut Vec<String>) {
    match c {
        None => {}
        Some(Cond::Cmp { field, .. }) => out.push(field.clone()),
        Some(Cond::Not(x)) => condition_fields(Some(x), out),
        Some(Cond::And(xs)) | Some(Cond::Or(xs)) => xs.iter().for_each(|x| condition_fields(Some(x), out)),
    }
}

fn val_text(v: &Val) -> PR<String> {
    Ok(match v {
        Val::N(n) => js_num_str(*n)?,
        Val::S(s) => format!("'{}'", s.replace('\'', "''")),
    })
}

fn op_text(op: &str) -> &'static str {
    match op {
        "=" => "=",
        "!=" => "!=",
        "<" => "<",
        "<=" => "<=",
        ">" => ">",
        ">=" => ">=",
        "in" => "IN",
        "contains" => "CONTAINS",
        "starts_with" => "STARTS WITH",
        _ => "ENDS WITH",
    }
}

fn compare_text(field: &str, op: &str, values: &[Val], negate: bool) -> PR<String> {
    let vals = if op == "in" {
        format!("({})", values.iter().map(val_text).collect::<PR<Vec<_>>>()?.join(", "))
    } else {
        val_text(values.first().unwrap_or(&Val::S(String::new())))?
    };
    Ok(format!("{field} {}{} {vals}", if negate { "NOT " } else { "" }, op_text(op)))
}

/// `formatCondition`: brackets only where needed. `parent`: 0 none, 1 and, 2 or, 3 not.
fn format_condition(c: &Cond, parent: u8) -> PR<String> {
    match c {
        Cond::Cmp { field, op, values } => compare_text(field, op, values, false),
        Cond::Not(inner) => {
            if let Cond::Cmp { field, op, values } = inner.as_ref() {
                if !(*op == "=" || *op == "!=" || ORDERED.contains(op)) {
                    return compare_text(field, op, values, true);
                }
            }
            Ok(format!("NOT {}", format_condition(inner, 3)?))
        }
        Cond::And(xs) | Cond::Or(xs) => {
            let is_and = matches!(c, Cond::And(_));
            let body = xs.iter().map(|x| format_condition(x, if is_and { 1 } else { 2 })).collect::<PR<Vec<_>>>()?.join(if is_and { " AND " } else { " OR " });
            let wrap = parent == 3 || (parent == 1 && !is_and);
            Ok(if wrap { format!("({body})") } else { body })
        }
    }
}

// ---------------------------------------------------------------- dates

#[derive(Clone)]
enum QTime {
    Rel(i64, char),
    Word(&'static str),
    Date(String),
}

fn day(s: &str) -> PR<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").or_else(|_| hb("day"))
}
fn day_s(d: NaiveDate) -> PR<String> {
    if d.year() < 1000 || d.year() > 9999 {
        return hb("year JS prints differently");
    }
    Ok(d.format("%Y-%m-%d").to_string())
}
fn add_days(s: &str, n: i64) -> PR<String> {
    day_s(day(s)? + chrono::Duration::days(n))
}
fn days_between(a: &str, b: &str) -> PR<i64> {
    Ok((day(b)? - day(a)?).num_days() + 1)
}
/// `Date.UTC(y, m0 + n, 1)` as a day.
fn month_start(s: &str, n: i64) -> PR<String> {
    let d = day(s)?;
    let total = d.year() as i64 * 12 + d.month0() as i64 + n;
    let nd = NaiveDate::from_ymd_opt(total.div_euclid(12) as i32, (total.rem_euclid(12) + 1) as u32, 1).ok_or(PErr::Hand("month".into()))?;
    day_s(nd)
}
fn day_key(ms: i64) -> PR<String> {
    let s = super::kit_batch8::day_key_ist(ms);
    day(&s)?;
    if !regex::Regex::new(r"^[0-9]{4}-").expect("year").is_match(&s) || s.starts_with('0') {
        return hb("year JS prints differently");
    }
    Ok(s)
}

/// JS `setUTCMonth` / `setUTCFullYear`: the same day and time, rolled over past a month's end.
fn shift_months(now: &DateTime<Utc>, months: i64) -> PR<i64> {
    let total = now.year() as i64 * 12 + now.month0() as i64 - months;
    let first = NaiveDate::from_ymd_opt(total.div_euclid(12) as i32, (total.rem_euclid(12) + 1) as u32, 1).ok_or(PErr::Hand("month".into()))?;
    let start = first.and_hms_opt(0, 0, 0).ok_or(PErr::Hand("time".into()))?.and_utc().timestamp_millis();
    let tod = now.timestamp_millis().rem_euclid(DAY_MS);
    Ok(start + (now.day() as i64 - 1) * DAY_MS + tod)
}

fn time_day(t: &QTime, now: &DateTime<Utc>) -> PR<String> {
    let ms = now.timestamp_millis();
    match t {
        QTime::Date(s) => Ok(s.clone()),
        QTime::Word(w) => day_key(ms - if *w == "yesterday" { DAY_MS } else { 0 }),
        QTime::Rel(n, 'm') => day_key(shift_months(now, *n)?),
        QTime::Rel(n, 'y') => day_key(shift_months(now, n * 12)?),
        QTime::Rel(n, u) => day_key(ms - n * if *u == 'w' { 7 } else { 1 } * DAY_MS),
    }
}

fn period_days(p: &str, now: &DateTime<Utc>, first: Option<&str>) -> PR<(String, String)> {
    let today = day_key(now.timestamp_millis())?;
    let td = day(&today)?;
    let (y, m) = (td.year(), td.month() as i32);
    let weekday = td.weekday().num_days_from_monday() as i64;
    let quarter = month_start(&format!("{y}-{:02}-01", m - ((m - 1) % 3)), 0)?;
    let fy = format!("{}-04-01", if m >= 4 { y } else { y - 1 });
    Ok(match p {
        "today" => (today.clone(), today),
        "yesterday" => (add_days(&today, -1)?, add_days(&today, -1)?),
        "this_week" => (add_days(&today, -weekday)?, today),
        "last_week" => (add_days(&today, -weekday - 7)?, add_days(&today, -weekday - 1)?),
        "this_month" => (month_start(&today, 0)?, today),
        "last_month" => (month_start(&today, -1)?, add_days(&month_start(&today, 0)?, -1)?),
        "this_quarter" => (quarter, today),
        "last_quarter" => (month_start(&quarter, -3)?, add_days(&quarter, -1)?),
        "this_year" => (format!("{y}-01-01"), today),
        "last_year" => (format!("{}-01-01", y - 1), format!("{}-12-31", y - 1)),
        "this_financial_year" => (fy, today),
        "last_financial_year" => (month_start(&fy, -12)?, add_days(&fy, -1)?),
        _ => {
            let widest = add_days(&time_day(&QTime::Rel(RANGE_MAX_YEARS, 'y'), now)?, 1)?;
            match first {
                None | Some("") => (widest, today),
                Some(f) => (if f < today.as_str() { f.to_string() } else { today.clone() }, today),
            }
        }
    })
}

fn range_problem(from: &str, to: &str) -> PR<Option<String>> {
    if from > to {
        return Ok(Some(format!("SINCE {from} is after UNTIL {to}. Swap them.")));
    }
    if days_between(from, to)? > 366 * RANGE_MAX_YEARS {
        return Ok(Some(format!("A query covers at most {RANGE_MAX_YEARS} years; {from} to {to} is longer. Use DURING all_time for the store's whole history.")));
    }
    Ok(None)
}

fn parse_time(t: &Tok) -> PR<QTime> {
    let rel = regex::Regex::new(r"^-([0-9]{1,4})([dwmyDWMY])$").expect("rel");
    if t.kind == K::Word {
        if let Some(c) = rel.captures(&t.text) {
            let unit = c[2].to_ascii_lowercase().chars().next().unwrap_or('d');
            return Ok(QTime::Rel(c[1].parse().unwrap_or(0), unit));
        }
    }
    let lower = t.text.to_lowercase();
    if let Some(w) = TIME_WORDS.iter().find(|w| **w == lower) {
        return Ok(QTime::Word(w));
    }
    let date = regex::Regex::new(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})$").expect("date");
    if let Some(c) = date.captures(&t.text) {
        let (y, m, d): (i32, u32, u32) = (c[1].parse().unwrap_or(0), c[2].parse().unwrap_or(0), c[3].parse().unwrap_or(0));
        if (1..=12).contains(&m) && (1..=31).contains(&d) {
            if NaiveDate::from_ymd_opt(y, m, d).is_none() {
                return hb("a date JS rolls over");
            }
            return Ok(QTime::Date(t.text.clone()));
        }
    }
    if let Some(p) = PERIODS.iter().find(|p| **p == lower) {
        return fail(t.line, format!("Use DURING {p} for a named range."), None);
    }
    fail(t.line, format!("“{}” is not a time. Use -30d, -4w, -3m, -2y, today or 2026-10-01.", t.text), None)
}

// ---------------------------------------------------------------- the query

struct Query {
    table: &'static str,
    show: Vec<String>,
    where_: Option<Cond>,
    group_by: Vec<String>,
    having: Option<Cond>,
    since: QTime,
    until: QTime,
    during: Option<&'static str>,
    compare: Option<&'static str>,
    order_by: Option<(String, &'static str)>,
    limit: i64,
}

fn query_days(q: &Query, now: &DateTime<Utc>, first: Option<&str>) -> PR<(String, String)> {
    match q.during {
        Some(p) => period_days(p, now, first),
        None => Ok((time_day(&q.since, now)?, time_day(&q.until, now)?)),
    }
}

fn query_fields(q: &Query) -> Vec<String> {
    let mut all: Vec<String> = q.show.clone();
    all.extend(q.group_by.iter().cloned());
    condition_fields(q.where_.as_ref(), &mut all);
    condition_fields(q.having.as_ref(), &mut all);
    let mut seen = HashSet::new();
    all.into_iter().filter(|x| seen.insert(x.clone())).collect()
}

fn read_group_by(c: &mut Cursor, fs: &[Field], names: &[&str]) -> PR<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    loop {
        let f = c.next("a field to group by")?;
        if !f.text.is_ascii() {
            return hb("non-ASCII field");
        }
        let name = f.text.to_ascii_lowercase();
        let Some(fd) = field(fs, &name) else { return fail(f.line, format!("Unknown field “{}”.", f.text), closest(&f.text, names)?) };
        if fd.metric {
            return fail(f.line, format!("“{}” is a number; GROUP BY needs a field like state or day.", f.text), None);
        }
        if fd.filter_only {
            return fail(f.line, format!("“{name}” can only filter (one row can have many); use it in WHERE."), None);
        }
        if out.contains(&name) {
            return fail(f.line, format!("“{name}” is already in GROUP BY."), None);
        }
        out.push(name);
        if out.len() > GROUP_MAX {
            return fail(f.line, format!("GROUP BY takes at most {GROUP_MAX} fields."), None);
        }
        if !c.symbol(",") {
            return Ok(out);
        }
    }
}

fn parse_query(source: &str, now: &DateTime<Utc>) -> PR<Query> {
    let mut c = Cursor { toks: tokenize(source)?, i: 0 };
    let mut seen: HashSet<&'static str> = HashSet::new();
    fn once(seen: &mut HashSet<&'static str>, t: &Tok, clause: &'static str, hint: &str) -> PR<()> {
        if !seen.insert(clause) {
            return fail(t.line, format!("{clause} appears twice.{hint}"), None);
        }
        Ok(())
    }
    if let Some(open) = c.toks.iter().find(|t| t.kind == K::Str && t.open) {
        return fail(open.line, "Close the quote around the value.", None);
    }
    if !c.keyword("FROM") {
        return fail(c.line(), "A query starts with FROM, e.g. FROM sales.", None);
    }
    let tt = c.next("a table")?;
    let tl = tt.text.to_lowercase();
    let Some(table) = TABLES.iter().find(|n| **n == tl).copied() else {
        return fail(tt.line, format!("Unknown table “{}”.", tt.text), closest(&tt.text, TABLES)?);
    };
    let fs = fields(table);
    let names: Vec<&str> = fs.iter().map(|f| f.name.as_str()).collect();
    if !c.keyword("SHOW") {
        return fail(c.line(), "Add SHOW and the numbers you want.", None);
    }
    let mut show: Vec<String> = Vec::new();
    loop {
        let f = c.next("a field")?;
        if !f.text.is_ascii() {
            return hb("non-ASCII field");
        }
        let Some(fd) = field(&fs, &f.text.to_ascii_lowercase()) else { return fail(f.line, format!("Unknown field “{}”.", f.text), closest(&f.text, &names)?) };
        if !fd.metric {
            return fail(f.line, format!("“{}” splits rows; use it in GROUP BY, not SHOW.", f.text), None);
        }
        if !show.contains(&fd.name) {
            show.push(fd.name.clone());
        }
        if !c.symbol(",") {
            break;
        }
    }
    let mut q = Query { table, show, where_: None, group_by: vec![], having: None, since: QTime::Rel(30, 'd'), until: QTime::Word("today"), during: None, compare: None, order_by: None, limit: LIMIT_DEFAULT };
    let mut having_line = 0;
    let mut order_line = 0;
    while let Some(t0) = c.peek(0).cloned() {
        if c.keyword("WHERE") {
            once(&mut seen, &t0, "WHERE", " Join conditions with AND or OR.")?;
            q.where_ = Some(parse_condition(&mut c, &fs, true)?);
        } else if c.keyword("GROUP BY") {
            once(&mut seen, &t0, "GROUP BY", " List the fields after one GROUP BY, with commas.")?;
            q.group_by = read_group_by(&mut c, &fs, &names)?;
        } else if c.keyword("HAVING") {
            once(&mut seen, &t0, "HAVING", " Join conditions with AND or OR.")?;
            having_line = t0.line;
            q.having = Some(parse_condition(&mut c, &fs, false)?);
        } else if c.keyword("SINCE") {
            once(&mut seen, &t0, "SINCE", "")?;
            q.since = parse_time(&c.next("a time")?)?;
        } else if c.keyword("UNTIL") {
            once(&mut seen, &t0, "UNTIL", "")?;
            q.until = parse_time(&c.next("a time")?)?;
        } else if c.keyword("DURING") {
            once(&mut seen, &t0, "DURING", "")?;
            let p = c.next("a range like last_month or all_time")?;
            let pl = p.text.to_lowercase();
            match PERIODS.iter().find(|o| **o == pl) {
                Some(o) => q.during = Some(o),
                None => return fail(p.line, format!("“{}” is not a range DURING knows.", p.text), closest(&p.text, PERIODS)?),
            }
        } else if c.keyword("COMPARE TO") {
            once(&mut seen, &t0, "COMPARE TO", "")?;
            let v = c.next("previous_period or previous_year")?;
            let vl = v.text.to_lowercase();
            match COMPARE_OPTIONS.iter().find(|o| **o == vl) {
                Some(o) => q.compare = Some(o),
                None => return fail(v.line, "Compare to previous_period or previous_year.", closest(&v.text, COMPARE_OPTIONS)?),
            }
        } else if c.keyword("ORDER BY") {
            once(&mut seen, &t0, "ORDER BY", "")?;
            let f = c.next("a field to sort by")?;
            if !f.text.is_ascii() {
                return hb("non-ASCII sort field");
            }
            let dir = match c.peek(0).map(|t| t.upper.as_str()) {
                Some("ASC") => {
                    c.i += 1;
                    "asc"
                }
                Some("DESC") => {
                    c.i += 1;
                    "desc"
                }
                _ => "desc",
            };
            q.order_by = Some((f.text.to_ascii_lowercase(), dir));
            order_line = f.line;
        } else if c.keyword("LIMIT") {
            once(&mut seen, &t0, "LIMIT", "")?;
            let n = c.next("a number")?;
            match js_number(&n.text)? {
                Some(v) if v.fract() == 0.0 && v >= 1.0 && v <= LIMIT_MAX as f64 => q.limit = v as i64,
                _ => return fail(n.line, format!("LIMIT takes a whole number from 1 to {LIMIT_MAX}."), None),
            }
        } else {
            let hint = if t0.kind == K::Word { closest(&t0.text, CLAUSES)? } else { None };
            return fail(t0.line, format!("Unexpected “{}”.", t0.text), hint);
        }
    }
    if let Some((of, _)) = &q.order_by {
        if !q.show.contains(of) && !q.group_by.contains(of) {
            let mut opts: Vec<&str> = q.show.iter().map(String::as_str).collect();
            opts.extend(q.group_by.iter().map(String::as_str));
            return fail(order_line, "Sort by a field the query shows or groups by.", closest(of, &opts)?);
        }
    }
    if q.having.is_some() && q.group_by.is_empty() {
        return fail(having_line, "HAVING keeps some groups: add GROUP BY first, or filter rows with WHERE.", None);
    }
    if q.during.is_some() && (seen.contains("SINCE") || seen.contains("UNTIL")) {
        return fail(c.last_line(), "Use DURING or SINCE / UNTIL, not both.", None);
    }
    if q.during != Some("all_time") {
        let (from, to) = query_days(&q, now, None)?;
        if let Some(p) = range_problem(&from, &to)? {
            let at = c.toks.iter().find(|x| x.upper == "SINCE" || x.upper == "DURING" || x.upper == "UNTIL").map_or(1, |x| x.line);
            return fail(at, p, None);
        }
    }
    Ok(q)
}

fn time_text(t: &QTime) -> String {
    match t {
        QTime::Rel(n, u) => format!("-{n}{u}"),
        QTime::Word(w) => w.to_string(),
        QTime::Date(s) => s.clone(),
    }
}

/// `formatQuery`: one clause per line.
fn format_query(q: &Query) -> PR<String> {
    let mut lines = vec![format!("FROM {}", q.table), format!("  SHOW {}", q.show.join(", "))];
    if let Some(w) = &q.where_ {
        lines.push(format!("  WHERE {}", format_condition(w, 0)?));
    }
    if !q.group_by.is_empty() {
        lines.push(format!("  GROUP BY {}", q.group_by.join(", ")));
    }
    if let Some(h) = &q.having {
        lines.push(format!("  HAVING {}", format_condition(h, 0)?));
    }
    lines.push(match q.during {
        Some(d) => format!("  DURING {d}"),
        None => format!("  SINCE {} UNTIL {}", time_text(&q.since), time_text(&q.until)),
    });
    if let Some(c) = q.compare {
        lines.push(format!("  COMPARE TO {c}"));
    }
    if let Some((f, d)) = &q.order_by {
        lines.push(format!("  ORDER BY {f} {}", d.to_ascii_uppercase()));
    }
    lines.push(format!("  LIMIT {}", q.limit));
    Ok(lines.join("\n"))
}

// ---------------------------------------------------------------- SQL

struct TSql {
    exprs: HashMap<String, String>,
    filters: HashMap<String, String>,
    from: String,
    base: String,
    at: String,
}

fn table_sql(table: &str, with_cancelled: bool) -> TSql {
    let t = &konst!("analytics_query")["tables"][table];
    let map = |v: &Value| -> HashMap<String, String> { v.as_object().map(|o| o.iter().map(|(k, x)| (k.clone(), x.as_str().unwrap_or("").to_string())).collect()).unwrap_or_default() };
    TSql {
        exprs: map(&t["exprs"]),
        filters: map(&t["filters"]),
        from: t["from"].as_str().unwrap_or("").into(),
        base: t[if with_cancelled { "baseCancelled" } else { "base" }].as_str().unwrap_or("").into(),
        at: t["at"].as_str().unwrap_or("").into(),
    }
}

fn state_value(v: &str) -> String {
    let want = super::input::js_trim(v).to_lowercase();
    if let Some(o) = konst!("analytics_query")["states"].as_object() {
        for (code, name) in o {
            if name.as_str().is_some_and(|n| n.to_lowercase() == want) {
                return code.clone();
            }
        }
    }
    v.to_string()
}

fn text_test(s: &mut Sql, value: &str, op: &str, values: &[String]) -> String {
    let first = values.first().cloned().unwrap_or_default();
    let x = format!("lower({value})");
    let v = |s: &mut Sql| format!("lower({}::text)", s.p(first.clone()));
    match op {
        "in" => {
            let items: Vec<String> = values.iter().map(|e| format!("lower({}::text)", s.p(e.clone()))).collect();
            format!("{x} in ({})", items.join(", "))
        }
        "contains" => format!("strpos({x}, {}) > 0", v(s)),
        "starts_with" => format!("starts_with({x}, {})", v(s)),
        "ends_with" => {
            let a = v(s);
            let b = v(s);
            format!("right({x}, char_length({a})) = {b}")
        }
        "!=" => format!("{x} <> {}", v(s)),
        _ => format!("{x} {op} {}", v(s)),
    }
}

/// Fills a filter template's `{{inner value}}` with a test on it.
fn fill(template: &str, test: impl FnOnce(&str) -> String) -> PR<String> {
    let (a, rest) = template.split_once("{{").ok_or(PErr::Hand("filter template".into()))?;
    let (inner, b) = rest.split_once("}}").ok_or(PErr::Hand("filter template".into()))?;
    Ok(format!("{a}{}{b}", test(inner)))
}

fn where_sql(s: &mut Sql, c: &Cond, t: &TSql, fs: &[Field]) -> PR<String> {
    match c {
        Cond::Not(x) => Ok(format!("(not {})", where_sql(s, x, t, fs)?)),
        Cond::And(xs) | Cond::Or(xs) => {
            let mut parts = Vec::new();
            for x in xs {
                parts.push(where_sql(s, x, t, fs)?);
            }
            Ok(format!("({})", parts.join(if matches!(c, Cond::And(_)) { " and " } else { " or " })))
        }
        Cond::Cmp { field: fname, op, values } => {
            let mut vals = Vec::new();
            for v in values {
                let sv = match v {
                    Val::S(x) => x.clone(),
                    Val::N(n) => js_num_str(*n)?,
                };
                vals.push(if fname == "state" { state_value(&sv) } else { sv });
            }
            if let Some(tpl) = t.filters.get(fname) {
                if *op == "!=" {
                    return Ok(format!("(not {})", fill(tpl, |inner| text_test(s, inner, "=", &vals))?));
                }
                return fill(tpl, |inner| text_test(s, inner, op, &vals));
            }
            match (t.exprs.get(fname), field(fs, fname)) {
                (Some(e), Some(f)) if !f.metric => Ok(text_test(s, e, op, &vals)),
                _ => hb("no SQL for the WHERE field (TS throws)"),
            }
        }
    }
}

fn having_sql(s: &mut Sql, c: &Cond, t: &TSql, fs: &[Field]) -> PR<String> {
    match c {
        Cond::Not(x) => Ok(format!("(not {})", having_sql(s, x, t, fs)?)),
        Cond::And(xs) | Cond::Or(xs) => {
            let mut parts = Vec::new();
            for x in xs {
                parts.push(having_sql(s, x, t, fs)?);
            }
            Ok(format!("({})", parts.join(if matches!(c, Cond::And(_)) { " and " } else { " or " })))
        }
        Cond::Cmp { field: fname, op, values } => {
            let (Some(e), Some(f)) = (t.exprs.get(fname), field(fs, fname)) else { return hb("no SQL for the HAVING field") };
            if !f.metric {
                return hb("no SQL for the HAVING field");
            }
            let n = match values.first() {
                Some(Val::N(n)) => *n,
                _ => return hb("HAVING value"),
            };
            let v = match f.ftype.as_str() {
                "money" => js_round(n * 100.0),
                "percent" => n / 100.0,
                _ => n,
            };
            let sop = match *op {
                "!=" => "<>",
                "=" | "<" | "<=" | ">" | ">=" => op,
                _ => return hb("HAVING operator"),
            };
            Ok(format!("{e} {sop} {}::text::numeric", s.p(js_num_str(v)?)))
        }
    }
}

struct Span {
    from: DateTime<Utc>,
    to: DateTime<Utc>,
}

fn ist_start(d: &str) -> PR<DateTime<Utc>> {
    let ms = day(d)?.and_hms_opt(0, 0, 0).ok_or(PErr::Hand("time".into()))?.and_utc().timestamp_millis() - 330 * 60_000;
    DateTime::<Utc>::from_timestamp_millis(ms).ok_or(PErr::Hand("time".into()))
}
fn span_of(from: &str, to: &str) -> PR<Span> {
    Ok(Span { from: ist_start(from)?, to: ist_start(&add_days(to, 1)?)? })
}

/// One result row: dimension keys as text, metrics as JS numbers (`value`).
struct Row {
    dims: Vec<Option<String>>,
    metrics: HashMap<String, V>,
}

async fn run(ctx: &Ctx<'_>, q: &Query, t: &TSql, fs: &[Field], span: &Span, grouped: bool) -> R<Vec<Row>> {
    let dims: &[String] = if grouped { &q.group_by } else { &[] };
    let mut s = Sql::default();
    let mut select: Vec<String> = dims.iter().enumerate().map(|(i, d)| format!(r#"{} as "k{i}""#, t.exprs.get(d).cloned().unwrap_or_default())).collect();
    select.extend(q.show.iter().map(|m| format!(r#"{} as "{m}""#, t.exprs.get(m).cloned().unwrap_or_default())));
    let mut conds = vec![t.base.clone(), format!("{} >= {}::timestamptz", t.at, s.p(span.from)), format!("{} < {}::timestamptz", t.at, s.p(span.to))];
    if let Some(w) = &q.where_ {
        conds.push(where_sql(&mut s, w, t, fs).map_err(pe)?);
    }
    // rust-api-ok: fixed expressions TS wrote; typed values are placeholders
    let mut sql = format!("select {} from {} where {}", select.join(", "), t.from, conds.join(" and "));
    if !dims.is_empty() {
        let positions: Vec<String> = (1..=dims.len()).map(|i| i.to_string()).collect();
        sql.push_str(&format!(" group by {}", positions.join(", ")));
        if let Some(h) = &q.having {
            sql.push_str(&format!(" having {}", having_sql(&mut s, h, t, fs).map_err(pe)?));
        }
        let mut sorts = Vec::new();
        if let Some((f, dir)) = &q.order_by {
            let at = match q.group_by.iter().position(|g| g == f) {
                Some(i) => i + 1,
                None => dims.len() + q.show.iter().position(|m| m == f).unwrap_or(0) + 1,
            };
            sorts.push(format!("{at} {} nulls last", if *dir == "asc" { "asc" } else { "desc" }));
        }
        sorts.extend(positions.iter().map(|p| format!("{p} asc")));
        sql.push_str(&format!(" order by {}", sorts.join(", ")));
        sql.push_str(&format!(" limit {}", s.p(q.limit)));
    }
    let refs = s.refs();
    // rust-api-ok: fixed expressions TS wrote (consts/analytics_query.json); every typed value is a placeholder; LIMIT <= 1000
    let rows = query_c(ctx, &sql, &refs).await?;
    let mut out = Vec::new();
    for r in &rows {
        let mut d = Vec::new();
        for i in 0..dims.len() {
            let ty = r.columns()[i].type_().clone();
            if ty != Type::TEXT && ty != Type::VARCHAR {
                return Err(hand_back(format!("dimension of type {ty}")));
            }
            d.push(r.get::<_, Option<String>>(i));
        }
        let mut m = HashMap::new();
        for (k, name) in q.show.iter().enumerate() {
            let i = dims.len() + k;
            let ty = r.columns()[i].type_().clone();
            let v = match ty {
                Type::INT4 => r.get::<_, Option<i32>>(i).map_or(V::Null, |x| V::I(x as i64)),
                Type::INT8 => match r.get::<_, Option<i64>>(i) {
                    Some(x) if x.abs() > 9_007_199_254_740_991 => return Err(hand_back("number past 2^53")),
                    Some(x) => V::I(x),
                    None => V::Null,
                },
                Type::FLOAT8 => r.get::<_, Option<f64>>(i).map_or(V::Null, V::F),
                _ => return Err(hand_back(format!("metric of type {ty}"))),
            };
            m.insert(name.clone(), v);
        }
        out.push(Row { dims: d, metrics: m });
    }
    Ok(out)
}

fn pe(e: PErr) -> Out {
    match e {
        PErr::Hand(w) => hand_back(w),
        PErr::Problem(l, m, _) => hand_back(format!("unexpected query problem at {l}: {m}")),
    }
}

fn problem(line: usize, message: &str, suggestion: Option<String>) -> V {
    V::obj().set("ok", false).set("error", V::obj().set("line", line as i64).set("message", message).set("suggestion", suggestion.map(V::S).unwrap_or(V::Null)).build()).build()
}

/// `lastYear`: the same day a year earlier (29 Feb becomes 28 Feb).
fn last_year(d: &str) -> PR<String> {
    let nd = day(d)?;
    let y = nd.year() - 1;
    if y < 1000 {
        return hb("year");
    }
    Ok(match NaiveDate::from_ymd_opt(y, nd.month(), nd.day()) {
        Some(p) => p.format("%Y-%m-%d").to_string(),
        None => format!("{y}-{:02}-28", nd.month()),
    })
}

fn kind_of(t: &str) -> &'static str {
    match t {
        "money" => "money",
        "number" => "count",
        "percent" => "percent",
        "text" => "text",
        "date" => "date",
        "month" => "month",
        "state" => "state",
        _ => "payment",
    }
}

fn key_of(r: &Row, grouping: usize) -> String {
    if grouping == 0 {
        return "total".into();
    }
    r.dims.iter().take(grouping).map(|d| d.clone().unwrap_or_default()).collect::<Vec<_>>().join(" · ")
}

/// `analytics.query`.
/// `parseQuery(source)` for a saved custom query (saved-reports `checkedQuery`): None when it
/// parses, the line and message of a problem, or Err to hand back.
pub(super) fn query_problem(source: &str) -> Result<Option<(usize, String)>, String> {
    match parse_query(source, &Utc::now()) {
        Ok(_) => Ok(None),
        Err(PErr::Problem(l, m, _)) => Ok(Some((l, m))),
        Err(PErr::Hand(w)) => Err(w),
    }
}

/// `parseQuery` then `formatQuery`, for "Refine with AI" (`kit_writes_ai1`): the formatted query,
/// or the problem (line, message, suggestion); Err to hand back.
pub(super) fn parse_and_format(source: &str) -> Result<Result<String, (usize, String, Option<String>)>, String> {
    match parse_query(source, &Utc::now()) {
        Ok(q) => match format_query(&q) {
            Ok(text) => Ok(Ok(text)),
            Err(PErr::Hand(w)) => Err(w),
            Err(PErr::Problem(l, m, _)) => Err(format!("format problem at {l}: {m}")),
        },
        Err(PErr::Problem(l, m, s)) => Ok(Err((l, m, s))),
        Err(PErr::Hand(w)) => Err(w),
    }
}

pub async fn analytics_query(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let source = match i.raw().get("source") {
        Some(Value::String(s)) if s.encode_utf16().count() <= QUERY_MAX => s.clone(),
        _ => return Err(super::bad_input("source")),
    };
    let started = std::time::Instant::now();
    let now = Utc::now();
    let q = match parse_query(&source, &now) {
        Ok(q) => q,
        Err(PErr::Problem(l, m, s)) => return Ok(problem(l, &m, s)),
        Err(PErr::Hand(w)) => return Err(hand_back(w)),
    };
    let qfields = query_fields(&q);
    if !ctx.scope.can("customers.read") && qfields.iter().any(|f| f == "customer_name") {
        return Ok(problem(1, "Your role cannot see customer names.", None));
    }
    query_c(ctx, "set local statement_timeout = '15s'", &[]).await?;
    let first = if q.during == Some("all_time") {
        let nt = konst!("analytics_query")["notTest"].as_str().unwrap_or("false");
        // rust-api-ok: the not-test fragment TS wrote; one aggregate row
        let r = query_c(ctx, &format!(r#"select to_char(min("order"."placed_at") at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as first from "order" where "order"."status" <> 'draft' and {nt}"#), &[]).await?;
        r.first().and_then(|x| x.get::<_, Option<String>>(0))
    } else {
        None
    };
    let (from, to) = query_days(&q, &now, first.as_deref()).map_err(pe)?;
    if let Some(p) = range_problem(&from, &to).map_err(pe)? {
        return Ok(problem(1, &p, None));
    }
    let length = days_between(&from, &to).map_err(pe)?;
    let span = span_of(&from, &to).map_err(pe)?;
    let before: Option<(String, String)> = match q.compare {
        Some("previous_period") => Some((add_days(&from, -length).map_err(pe)?, add_days(&from, -1).map_err(pe)?)),
        Some(_) => Some((last_year(&from).map_err(pe)?, last_year(&to).map_err(pe)?)),
        None => None,
    };
    let cancelled: Vec<&str> = konst!("analytics_query")["cancelled"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let with_cancelled = qfields.iter().any(|f| cancelled.contains(&f.as_str()));
    let t = table_sql(q.table, with_cancelled);
    let fs = fields(q.table);
    let grouped = !q.group_by.is_empty();
    let rows = if grouped { Some(run(ctx, &q, &t, &fs, &span, true).await?) } else { None };
    let totals_row = run(ctx, &q, &t, &fs, &span, false).await?;
    let before_span = match &before {
        Some((a, b)) => Some(span_of(a, b).map_err(pe)?),
        None => None,
    };
    let prev_rows = match (&before_span, grouped) {
        (Some(sp), true) => Some(run(ctx, &q, &t, &fs, sp, true).await?),
        _ => None,
    };
    let prev_totals = match &before_span {
        Some(sp) => Some(run(ctx, &q, &t, &fs, sp, false).await?),
        None => None,
    };
    let metric = match &q.order_by {
        Some((f, _)) if q.show.contains(f) => f.clone(),
        _ => q.show[0].clone(),
    };
    let dim_fields: Vec<&Field> = q.group_by.iter().filter_map(|d| field(&fs, d)).collect();
    let mut columns: Vec<V> = dim_fields.iter().map(|f| V::obj().set("id", f.name.as_str()).set("kind", kind_of(&f.ftype)).build()).collect();
    columns.extend(q.show.iter().map(|m| V::obj().set("id", m.as_str()).set("kind", kind_of(field(&fs, m).map_or("number", |f| f.ftype.as_str()))).build()));
    let dims = q.group_by.len();
    let mut prev_by_key: HashMap<String, V> = HashMap::new();
    let (prev_src, prev_grouping) = match (&prev_rows, &prev_totals) {
        (Some(r), _) => (Some(r), dims),
        (None, Some(t)) => (Some(t), 0),
        _ => (None, 0),
    };
    for r in prev_src.into_iter().flatten() {
        prev_by_key.insert(key_of(r, prev_grouping), r.metrics.get(&metric).cloned().unwrap_or(V::Null));
    }
    let num = |v: &V| matches!(v, V::I(_) | V::F(_));
    let to_row = |r: &Row, grouping: usize| -> (String, V, V) {
        let key = key_of(r, grouping);
        let mut values = V::obj();
        for (i, f) in dim_fields.iter().enumerate() {
            values = values.set(&f.name, if grouping > 0 { V::S(r.dims.get(i).cloned().flatten().unwrap_or_default()) } else { V::Null });
        }
        for m in &q.show {
            values = values.set(m, r.metrics.get(m).cloned().unwrap_or(V::Null));
        }
        let prev = prev_by_key.get(&key).filter(|v| num(v)).cloned().unwrap_or(V::Null);
        let metric_v = r.metrics.get(&metric).cloned().unwrap_or(V::Null);
        (key.clone(), V::obj().set("key", key).set("values", values.build()).set("previous", prev.clone()).build(), V::obj().set("value", if num(&metric_v) { metric_v } else { V::I(0) }).set("previous", prev).build())
    };
    let result_rows: Vec<(String, V, V)> = match &rows {
        Some(rs) => rs.iter().map(|r| to_row(r, dims)).collect(),
        None => totals_row.iter().map(|r| to_row(r, 0)).collect(),
    };
    let totals_of = |rs: &[Row]| -> V {
        let mut o = V::obj();
        for m in &q.show {
            o = o.set(m, rs.first().and_then(|r| r.metrics.get(m).cloned()).unwrap_or(V::Null));
        }
        o.build()
    };
    let series = dims == 1 && ["day", "week", "month", "year"].contains(&q.group_by[0].as_str());
    let report = V::obj()
        .set("slug", "custom")
        .set("title", "Custom query")
        .set("description", "")
        .set("category", "sales")
        .set("available", true)
        .set("columns", V::A(columns))
        .set("metric", metric.as_str())
        .set("chart", if series { "series" } else { "bars" })
        .set("ranged", true)
        .build();
    let mut listed = Vec::new();
    if length <= LISTED_DAYS_MAX {
        for k in 0..length {
            listed.push(V::S(add_days(&from, k).map_err(pe)?));
        }
    }
    let chart: Vec<V> = result_rows
        .iter()
        .take(if series { usize::MAX } else { 12 })
        .map(|(k, _, c)| {
            let V::O(mut f) = c.clone() else { return V::Null };
            f.insert(0, ("label".into(), V::S(k.clone())));
            V::O(f)
        })
        .collect();
    let result = V::obj()
        .set("slug", "custom")
        .set("range", V::obj().set("key", "custom").set("from", from.as_str()).set("to", to.as_str()).set("days", V::A(listed)).build())
        .set("previousRange", before.as_ref().map_or(V::Null, |(a, b)| V::obj().set("from", a.as_str()).set("to", b.as_str()).build()))
        .set("rows", V::A(result_rows.iter().map(|(_, r, _)| r.clone()).collect()))
        .set("totals", totals_of(&totals_row))
        .set("previousTotals", prev_totals.as_deref().map_or(V::Null, totals_of))
        .set("chart", V::A(chart))
        .set("profit", V::Null)
        .build();
    let formatted = format_query(&q).map_err(pe)?;
    let ms = started.elapsed().as_millis() as i64;
    Ok(V::obj()
        .set("ok", true)
        .set("report", report)
        .set("result", result)
        .set("ms", ms)
        .set("query", formatted)
        .set("days", V::obj().set("from", from.as_str()).set("to", to.as_str()).build())
        .build())
}

// askai: what Ask AI's `analyticsQuery` tool (services/ai/query-tool.ts) reads from
// `runCustomQuery(tx, source, { now, customerNames })`: report columns and metric, result rows
// (key, values by column id), totals and previous totals (in SHOW order), previous range, days
// and the formatted query. Customer names are first names (`first_names`) or hidden (a problem).
pub(super) struct AskQuery {
    pub columns: Vec<(String, &'static str)>,
    pub metric: String,
    pub rows: Vec<(String, HashMap<String, V>)>,
    pub totals: Vec<(String, V)>,
    pub previous_totals: Option<Vec<(String, V)>>,
    pub previous_range: Option<(String, String)>,
    pub days: (String, String),
    pub query: String,
}

// askai: `runCustomQuery` for Ask AI; Ok(Err((line, message, suggestion))) is a query problem.
// The previous period's grouped rows (only `row.previous`, which the tool never reads) are not run.
pub(super) async fn ask_ai_query(ctx: &Ctx<'_>, source: &str, now: DateTime<Utc>, first_names: bool) -> R<Result<AskQuery, (usize, String, Option<String>)>> {
    let q = match parse_query(source, &now) {
        Ok(q) => q,
        Err(PErr::Problem(l, m, s)) => return Ok(Err((l, m, s))),
        Err(PErr::Hand(w)) => return Err(hand_back(w)),
    };
    let qfields = query_fields(&q);
    if !first_names && qfields.iter().any(|f| f == "customer_name") {
        return Ok(Err((1, "Your role cannot see customer names.".into(), None)));
    }
    query_c(ctx, "set local statement_timeout = '15s'", &[]).await?;
    let first = if q.during == Some("all_time") {
        let nt = konst!("analytics_query")["notTest"].as_str().unwrap_or("false");
        // rust-api-ok: the not-test fragment TS wrote; one aggregate row
        let r = query_c(ctx, &format!(r#"select to_char(min("order"."placed_at") at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as first from "order" where "order"."status" <> 'draft' and {nt}"#), &[]).await?;
        r.first().and_then(|x| x.get::<_, Option<String>>(0))
    } else {
        None
    };
    let (from, to) = query_days(&q, &now, first.as_deref()).map_err(pe)?;
    if let Some(p) = range_problem(&from, &to).map_err(pe)? {
        return Ok(Err((1, p, None)));
    }
    let length = days_between(&from, &to).map_err(pe)?;
    let span = span_of(&from, &to).map_err(pe)?;
    let before: Option<(String, String)> = match q.compare {
        Some("previous_period") => Some((add_days(&from, -length).map_err(pe)?, add_days(&from, -1).map_err(pe)?)),
        Some(_) => Some((last_year(&from).map_err(pe)?, last_year(&to).map_err(pe)?)),
        None => None,
    };
    let cancelled: Vec<&str> = konst!("analytics_query")["cancelled"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let mut t = table_sql(q.table, qfields.iter().any(|f| cancelled.contains(&f.as_str())));
    if t.exprs.contains_key("customer_name") {
        t.exprs.insert("customer_name".into(), r#"split_part(trim(coalesce("customer"."name", '')), ' ', 1)"#.into());
    }
    let fs = fields(q.table);
    let grouped = !q.group_by.is_empty();
    let rows = if grouped { Some(run(ctx, &q, &t, &fs, &span, true).await?) } else { None };
    let totals_row = run(ctx, &q, &t, &fs, &span, false).await?;
    let prev_totals = match &before {
        Some((a, b)) => Some(run(ctx, &q, &t, &fs, &span_of(a, b).map_err(pe)?, false).await?),
        None => None,
    };
    let metric = match &q.order_by {
        Some((f, _)) if q.show.contains(f) => f.clone(),
        _ => q.show[0].clone(),
    };
    let dim_fields: Vec<&Field> = q.group_by.iter().filter_map(|d| field(&fs, d)).collect();
    let mut columns: Vec<(String, &'static str)> = dim_fields.iter().map(|f| (f.name.clone(), kind_of(&f.ftype))).collect();
    columns.extend(q.show.iter().map(|m| (m.clone(), kind_of(field(&fs, m).map_or("number", |f| f.ftype.as_str())))));
    let to_row = |r: &Row, grouping: usize| -> (String, HashMap<String, V>) {
        let mut values = HashMap::new();
        for (i, f) in dim_fields.iter().enumerate() {
            values.insert(f.name.clone(), if grouping > 0 { V::S(r.dims.get(i).cloned().flatten().unwrap_or_default()) } else { V::Null });
        }
        for m in &q.show {
            values.insert(m.clone(), r.metrics.get(m).cloned().unwrap_or(V::Null));
        }
        (key_of(r, grouping), values)
    };
    let dims = q.group_by.len();
    let result_rows: Vec<(String, HashMap<String, V>)> = match &rows {
        Some(rs) => rs.iter().map(|r| to_row(r, dims)).collect(),
        None => totals_row.iter().map(|r| to_row(r, 0)).collect(),
    };
    let totals_of = |rs: &[Row]| -> Vec<(String, V)> {
        let mut out: Vec<(String, V)> = Vec::new();
        for m in &q.show {
            if !out.iter().any(|(k, _)| k == m) {
                out.push((m.clone(), rs.first().and_then(|r| r.metrics.get(m).cloned()).unwrap_or(V::Null)));
            }
        }
        out
    };
    Ok(Ok(AskQuery {
        columns,
        metric,
        rows: result_rows,
        totals: totals_of(&totals_row),
        previous_totals: prev_totals.as_deref().map(totals_of),
        previous_range: before,
        query: format_query(&q).map_err(pe)?,
        days: (from, to),
    }))
}
