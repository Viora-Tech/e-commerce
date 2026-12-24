//! Date filters: `date`, `date_to_xmlschema`, `date_to_rfc822`, `date_to_string`,
//! `date_to_long_string`, with LiquidJS's `strftime` and JavaScript's date parsing.
//! Dates print in the engine's zone (`Engine::tz_offset_minutes`, UTC by default).
//! Not ported: every legacy (non-ISO) date string V8 accepts; the common shapes are below.

use crate::liquid::context::Context;
use crate::liquid::engine::Engine;
use crate::liquid::error::Result;
use crate::liquid::value::*;
use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, Timelike};
use regex::Regex;
use std::sync::OnceLock;

/// A moment and the zone it prints in.
#[derive(Clone, Debug)]
pub struct LDate {
    pub utc_ms: f64,
    /// Minutes east of UTC.
    pub offset_east: i32,
    pub zone_name: String,
}

impl LDate {
    fn local(&self) -> NaiveDateTime {
        let ms = self.utc_ms as i64 + self.offset_east as i64 * 60_000;
        DateTime::from_timestamp_millis(ms).map(|d| d.naive_utc()).unwrap_or_default()
    }
}

const MONTHS: [&str; 12] = [
    "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
];
const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

fn iso_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(r"^([+-]\d{6}|\d{4})(?:-(\d{2})(?:-(\d{2}))?)?(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*(Z|z|[+-]\d{2}:?\d{2})?)?$")
            .expect("regex")
    })
}

fn slash_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^(\d{4})/(\d{1,2})/(\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$").expect("regex"))
}

fn words_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(
            r"^(?:[A-Za-z]+,?\s+)?(?:([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})|(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4}))(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*(GMT|UTC|Z|[+-]\d{4}|[+-]\d{2}:\d{2}))?$",
        )
        .expect("regex")
    })
}

fn month_index(name: &str) -> Option<u32> {
    let l = name.to_lowercase();
    if l.len() < 3 {
        return None;
    }
    MONTHS.iter().position(|m| m.to_lowercase().starts_with(&l[..3])).map(|i| i as u32 + 1)
}

fn offset_minutes(z: &str) -> Option<i32> {
    match z {
        "Z" | "z" | "GMT" | "UTC" => Some(0),
        _ => {
            let sign = if z.starts_with('-') { -1 } else { 1 };
            let digits: String = z.chars().filter(|c| c.is_ascii_digit()).collect();
            if digits.len() != 4 {
                return None;
            }
            let h: i32 = digits[..2].parse().ok()?;
            let m: i32 = digits[2..].parse().ok()?;
            Some(sign * (h * 60 + m))
        }
    }
}

fn to_ms(y: i32, mo: u32, d: u32, h: u32, mi: u32, s: u32, ms: u32) -> Option<f64> {
    let date = NaiveDate::from_ymd_opt(y, mo, d)?;
    let dt = date.and_hms_milli_opt(h, mi, s, ms)?;
    Some(dt.and_utc().timestamp_millis() as f64)
}

/// JavaScript `new Date(string)`: ISO forms (a date alone is UTC, a time without a zone is
/// local), plus the common legacy shapes. `None` when JavaScript would say "Invalid Date".
pub fn parse_js_date(s: &str, local_offset_east: i32) -> Option<f64> {
    let s = s.trim();
    if let Some(c) = iso_re().captures(s) {
        let y: i32 = c[1].parse().ok()?;
        let mo: u32 = c.get(2).map_or(Some(1), |m| m.as_str().parse().ok())?;
        let d: u32 = c.get(3).map_or(Some(1), |m| m.as_str().parse().ok())?;
        let Some(hh) = c.get(4) else {
            if s.contains(' ') {
                return None;
            }
            return to_ms(y, mo, d, 0, 0, 0, 0);
        };
        let h: u32 = hh.as_str().parse().ok()?;
        let mi: u32 = c[5].parse().ok()?;
        let sec: u32 = c.get(6).map_or(Some(0), |m| m.as_str().parse().ok())?;
        let frac = c.get(7).map_or(0, |m| {
            let f = format!("{:0<3}", m.as_str());
            f[..3].parse().unwrap_or(0)
        });
        let base = to_ms(y, mo, d, h, mi, sec, frac)?;
        let off = match c.get(8) {
            Some(z) => offset_minutes(z.as_str())?,
            None => local_offset_east,
        };
        return Some(base - off as f64 * 60_000.0);
    }
    if let Some(c) = slash_re().captures(s) {
        let n = |i: usize| c.get(i).map_or(Some(0), |m| m.as_str().parse::<u32>().ok());
        let base = to_ms(c[1].parse().ok()?, n(2)?, n(3)?, n(4)?, n(5)?, n(6)?, 0)?;
        return Some(base - local_offset_east as f64 * 60_000.0);
    }
    if let Some(c) = words_re().captures(s) {
        let (mon, day, year) = if c.get(1).is_some() { (&c[1], &c[2], &c[3]) } else { (&c[5], &c[4], &c[6]) };
        let n = |i: usize| c.get(i).map_or(Some(0), |m| m.as_str().parse::<u32>().ok());
        let base = to_ms(year.parse().ok()?, month_index(mon)?, day.parse().ok()?, n(7)?, n(8)?, n(9)?, 0)?;
        let off = match c.get(10) {
            Some(z) => offset_minutes(z.as_str())?,
            None => local_offset_east,
        };
        return Some(base - off as f64 * 60_000.0);
    }
    None
}

/// LiquidJS `parseDate`.
pub fn parse_date(ctx: &Context, v: &Value) -> Option<LDate> {
    let off = ctx.engine.tz_offset_minutes;
    let mk = |ms: f64| {
        if ms.is_nan() || ms.abs() > 8.64e15 {
            None
        } else {
            Some(LDate { utc_ms: ms, offset_east: off, zone_name: ctx.engine.tz_name.clone() })
        }
    };
    match to_value(v) {
        Value::Undefined | Value::Null => None,
        Value::Str(s) if &*s == "now" || &*s == "today" => mk(now_ms()),
        Value::Num(n) => mk(n * 1000.0),
        Value::Str(s) if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) => mk(str_to_number(&s) * 1000.0),
        Value::Str(s) => mk(parse_js_date(&s, off)?),
        Value::Bool(b) => mk(b as u8 as f64),
        _ => None,
    }
}

fn pad_start(s: String, width: usize, ch: char) -> String {
    let n = s.chars().count();
    if n >= width {
        s
    } else {
        format!("{}{}", ch.to_string().repeat(width - n), s)
    }
}

fn change_case(s: &str) -> String {
    if s.chars().any(|c| c.is_ascii_lowercase()) {
        s.to_uppercase()
    } else {
        s.to_lowercase()
    }
}

fn week_of_year(d: &NaiveDateTime, start: u32) -> String {
    let day = d.weekday().num_days_from_sunday();
    let since = (day + 7 - start) % 7;
    let doy = d.ordinal() as i64;
    (((doy - 1 - since as i64 + 7) as f64 / 7.0).floor() as i64).to_string()
}

fn hour12(h: u32) -> u32 {
    if h % 12 == 0 {
        12
    } else {
        h % 12
    }
}

fn convert(d: &LDate, l: &NaiveDateTime, conv: char, colon: bool, width: &str) -> Option<String> {
    let tz = |colon: bool| {
        let js_off = -d.offset_east;
        let n = js_off.abs();
        format!("{}{:02}{}{:02}", if js_off > 0 { '-' } else { '+' }, n / 60, if colon { ":" } else { "" }, n % 60)
    };
    let wd = l.weekday().num_days_from_sunday() as usize;
    Some(match conv {
        'a' => DAYS[wd][..3].to_string(),
        'A' => DAYS[wd].to_string(),
        'b' | 'h' => MONTHS[l.month0() as usize][..3].to_string(),
        'B' => MONTHS[l.month0() as usize].to_string(),
        'c' => format!(
            "{}/{}/{}, {}:{:02}:{:02} {}",
            l.month(),
            l.day(),
            l.year(),
            hour12(l.hour()),
            l.minute(),
            l.second(),
            if l.hour() < 12 { "AM" } else { "PM" }
        ),
        'C' => ((l.year() as f64) / 100.0).floor().to_string(),
        'd' | 'e' => l.day().to_string(),
        'H' | 'k' => l.hour().to_string(),
        'I' | 'l' => hour12(l.hour()).to_string(),
        'j' => l.ordinal().to_string(),
        'L' => (l.and_utc().timestamp_subsec_millis()).to_string(),
        'm' => l.month().to_string(),
        'M' => l.minute().to_string(),
        'N' => {
            let w: usize = width.parse().ok().filter(|w| *w > 0).unwrap_or(9);
            let s = format!("{:03}", l.and_utc().timestamp_subsec_millis());
            let s: String = s.chars().take(w).collect();
            format!("{s:0<w$}")
        }
        'p' => (if l.hour() < 12 { "AM" } else { "PM" }).into(),
        'P' => (if l.hour() < 12 { "am" } else { "pm" }).into(),
        'q' => {
            let day = l.day();
            (if [11, 12, 13].contains(&day) {
                "th"
            } else {
                match day % 10 {
                    1 => "st",
                    2 => "nd",
                    3 => "rd",
                    _ => "th",
                }
            })
            .into()
        }
        's' => ((d.utc_ms / 1000.0).floor() as i64).to_string(),
        'S' => l.second().to_string(),
        'u' => (if wd == 0 { 7 } else { wd }).to_string(),
        'U' => week_of_year(l, 0),
        'w' => wd.to_string(),
        'W' => week_of_year(l, 1),
        'x' => format!("{}/{}/{}", l.month(), l.day(), l.year()),
        'X' => format!("{}:{:02}:{:02} {}", hour12(l.hour()), l.minute(), l.second(), if l.hour() < 12 { "AM" } else { "PM" }),
        'y' => ((l.year() % 100 + 100) % 100).to_string(),
        'Y' => l.year().to_string(),
        'z' => tz(colon),
        'Z' => {
            if d.zone_name.is_empty() {
                tz(colon)
            } else {
                d.zone_name.clone()
            }
        }
        't' => "\t".into(),
        'n' => "\n".into(),
        '%' => "%".into(),
        _ => return None,
    })
}

fn pad_width(conv: char) -> usize {
    match conv {
        'C' | 'd' | 'e' | 'H' | 'I' | 'k' | 'l' | 'm' | 'M' | 'S' | 'U' | 'W' | 'y' => 2,
        'j' | 'L' => 3,
        _ => 0,
    }
}

/// LiquidJS `strftime`.
pub fn strftime(d: &LDate, fmt: &str) -> String {
    let l = d.local();
    let chars: Vec<char> = fmt.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] != '%' {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        let start = i;
        let mut j = i + 1;
        let mut flags = String::new();
        while j < chars.len() && "-_0^#:".contains(chars[j]) {
            flags.push(chars[j]);
            j += 1;
        }
        let mut width = String::new();
        while j < chars.len() && chars[j].is_ascii_digit() {
            width.push(chars[j]);
            j += 1;
        }
        if j < chars.len() && (chars[j] == 'E' || chars[j] == 'O') && j + 1 < chars.len() {
            j += 1;
        }
        if j >= chars.len() {
            // No conversion character: the regex does not match, the rest is literal.
            out.extend(&chars[start..]);
            break;
        }
        let conv = chars[j];
        let input: String = chars[start..=j].iter().collect();
        i = j + 1;
        let Some(mut ret) = convert(d, &l, conv, flags.contains(':'), &width) else {
            out.push_str(&input);
            continue;
        };
        let mut pad_char = if "aAbBceklpP".contains(conv) { ' ' } else { '0' };
        let mut pw = width.parse::<usize>().ok().filter(|w| *w > 0).unwrap_or_else(|| pad_width(conv));
        if flags.contains('^') {
            ret = ret.to_uppercase();
        } else if flags.contains('#') {
            ret = change_case(&ret);
        }
        if flags.contains('_') {
            pad_char = ' ';
        } else if flags.contains('0') {
            pad_char = '0';
        }
        if flags.contains('-') {
            pw = 0;
        }
        out.push_str(&pad_start(ret, pw, pad_char));
    }
    out
}

pub const DEFAULT_FORMAT: &str = "%A, %B %-e, %Y at %-l:%M %P %z";

/// LiquidJS `date(v, format)`: the input unchanged when it is not a date.
pub fn date(ctx: &mut Context, v: &Value, format: &Value) -> Result<Value> {
    let Some(d) = parse_date(ctx, v) else { return Ok(v.clone()) };
    let f = to_value(format);
    let f = if f.is_nil() { DEFAULT_FORMAT.to_string() } else { stringify(&f) };
    ctx.use_memory(f.len() as f64)?;
    Ok(Value::from(strftime(&d, &f)))
}

fn stringify_date(ctx: &mut Context, v: &Value, month: &str, kind: &Value, style: &Value) -> Result<Value> {
    let Some(d) = parse_date(ctx, v) else { return Ok(v.clone()) };
    let fmt = if kind.as_str() == Some("ordinal") {
        let day = d.local().day();
        if style.as_str() == Some("US") {
            format!("{month} {day}%q, %Y")
        } else {
            format!("{day}%q {month} %Y")
        }
    } else {
        format!("%d {month} %Y")
    };
    Ok(Value::from(strftime(&d, &fmt)))
}

pub fn register(e: &mut Engine) {
    e.register_filter("date", |ctx, v, a| date(ctx, &v, &a.js(0)));
    e.register_filter("date_to_xmlschema", |ctx, v, _| date(ctx, &v, &Value::from("%Y-%m-%dT%H:%M:%S%:z")));
    e.register_filter("date_to_rfc822", |ctx, v, _| date(ctx, &v, &Value::from("%a, %d %b %Y %H:%M:%S %z")));
    e.register_filter("date_to_string", |ctx, v, a| stringify_date(ctx, &v, "%b", &a.js(0), &a.js(1)));
    e.register_filter("date_to_long_string", |ctx, v, a| stringify_date(ctx, &v, "%B", &a.js(0), &a.js(1)));
}
