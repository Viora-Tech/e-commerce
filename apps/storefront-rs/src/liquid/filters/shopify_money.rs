//! Shopify's money filters as our TypeScript engine has them (`filters.ts:132`–`142`,
//! `filter-values.ts` `money`): `money`, `money_with_currency`, `money_without_currency`,
//! `money_without_trailing_zeros`. Amounts are hundredths (paise).
//!
//! Two formatters, ported from `packages/money/src/format.ts`:
//! - `format_with_money_format`: a Shopify money format (`₹{{amount}}`), via JavaScript's
//!   `toFixed` (exact value, ties away from zero).
//! - `format_money`: `formatMoney(minor, currency)`, i.e. `Intl.NumberFormat` currency style in the
//!   currency's default locale (ICU: shortest digits, then half-up). The per-currency patterns
//!   below are what Bun's ICU prints (checked 24 Dec 2026).

use crate::liquid::context::Context;
use crate::liquid::engine::Engine;
use crate::liquid::error::{Error, Result};
use crate::liquid::filters::Args;
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::value::{js_number, num_to_string, Value};

/// How one currency prints in its default locale (`CURRENCIES` in `@commerce/money`).
pub struct CurrencyStyle {
    pub code: &'static str,
    /// Decimal places of the minor unit.
    pub minor: u32,
    /// Text before the number, and before a negative number.
    pub pos: &'static str,
    pub neg: &'static str,
    /// Indian grouping (12,34,567) instead of thousands.
    pub indian: bool,
    pub group: &'static str,
    pub point: &'static str,
}

const fn cs(code: &'static str, minor: u32, pos: &'static str, neg: &'static str) -> CurrencyStyle {
    CurrencyStyle { code, minor, pos, neg, indian: false, group: ",", point: "." }
}

pub const CURRENCY_STYLES: &[CurrencyStyle] = &[
    CurrencyStyle { code: "INR", minor: 2, pos: "₹", neg: "-₹", indian: true, group: ",", point: "." },
    cs("USD", 2, "$", "-$"),
    cs("EUR", 2, "€", "-€"),
    cs("AED", 2, "AED\u{a0}", "-AED\u{a0}"),
    cs("GBP", 2, "£", "-£"),
    cs("SAR", 2, "SAR\u{a0}", "-SAR\u{a0}"),
    cs("QAR", 2, "QAR\u{a0}", "-QAR\u{a0}"),
    cs("KWD", 3, "KWD\u{a0}", "-KWD\u{a0}"),
    cs("OMR", 3, "OMR\u{a0}", "-OMR\u{a0}"),
    cs("BHD", 3, "BHD\u{a0}", "-BHD\u{a0}"),
    cs("SGD", 2, "$", "-$"),
    cs("AUD", 2, "$", "-$"),
    cs("CAD", 2, "$", "-$"),
    cs("MYR", 2, "RM\u{a0}", "-RM\u{a0}"),
    cs("NPR", 2, "NPR\u{a0}", "-NPR\u{a0}"),
    cs("LKR", 2, "LKR\u{a0}", "-LKR\u{a0}"),
    cs("BDT", 2, "BDT\u{a0}", "-BDT\u{a0}"),
    cs("JPY", 0, "¥", "-¥"),
    CurrencyStyle { code: "CHF", minor: 2, pos: "CHF\u{a0}", neg: "CHF-", indian: false, group: "'", point: "." },
    cs("NZD", 2, "$", "-$"),
    cs("HKD", 2, "HK$", "-HK$"),
    CurrencyStyle { code: "ZAR", minor: 2, pos: "R\u{a0}", neg: "-R\u{a0}", indian: false, group: "\u{a0}", point: "," },
];

pub fn currency_style(code: &str) -> Option<&'static CurrencyStyle> {
    CURRENCY_STYLES.iter().find(|c| c.code == code)
}

/// JavaScript `Math.round` (half up, keeps -0).
pub fn js_round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && (x < 0.0 || x.is_sign_negative()) {
        -0.0
    } else {
        r
    }
}

/// `n.toFixed(d)` for `n >= 0`: the exact value rounded, a tie goes up; `String(n)` from 1e21.
pub fn js_to_fixed(n: f64, d: usize) -> String {
    if !n.is_finite() || n >= 1e21 {
        return num_to_string(n);
    }
    let s = format!("{:.*}", d, n);
    // Rust rounds an exact tie to even, JavaScript up. A tie means n * 2 * 10^d is an odd integer.
    let bits = n.to_bits();
    let exp = ((bits >> 52) & 0x7ff) as i32;
    let frac = bits & ((1u64 << 52) - 1);
    let (m, e) = if exp == 0 { (frac, -1074) } else { (frac | (1u64 << 52), exp - 1075) };
    if m == 0 || e >= 0 || d > 15 {
        return s;
    }
    let sh = (-e) as u32;
    if sh >= 120 {
        return s;
    }
    let p = m as u128 * 2 * 10u128.pow(d as u32);
    let mask = (1u128 << sh) - 1;
    if p & mask != 0 || (p >> sh) & 1 == 0 {
        return s;
    }
    // Tie: round the magnitude up instead.
    let down = (p >> sh) / 2; // n * 10^d, rounded down
    let up = down + 1;
    let digits = up.to_string();
    if d == 0 {
        return digits;
    }
    let digits = format!("{:0>width$}", digits, width = d + 1);
    let (w, f) = digits.split_at(digits.len() - d);
    format!("{w}.{f}")
}

/// The `/\B(?=(\d{3})+(?!\d))/g` grouping of `formatWithMoneyFormat`.
fn group_js(n: &str, sep: &str) -> String {
    let chars: Vec<char> = n.chars().collect();
    let word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let mut out = String::new();
    for (i, &c) in chars.iter().enumerate() {
        if i > 0 && word(chars[i - 1]) && c.is_ascii_digit() {
            let run = chars[i..].iter().take_while(|c| c.is_ascii_digit()).count();
            if run % 3 == 0 {
                out.push_str(sep);
            }
        }
        out.push(c);
    }
    out
}

/// Replaces `{{ name }}` placeholders (`/{{\s*(<class>+)\s*}}/g`), `class` deciding name chars.
pub fn replace_placeholders(text: &str, dots: bool, mut f: impl FnMut(&str) -> String) -> String {
    let name_char = |c: char| c.is_ascii_alphanumeric() || c == '_' || (dots && c == '.');
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("{{") {
        out.push_str(&rest[..at]);
        let after = &rest[at + 2..];
        let inner = after.trim_start_matches(crate::liquid::value::js_space);
        let name_len: usize = inner.chars().take_while(|c| name_char(*c)).map(char::len_utf8).sum();
        let tail = inner[name_len..].trim_start_matches(crate::liquid::value::js_space);
        if name_len > 0 && tail.starts_with("}}") {
            out.push_str(&f(&inner[..name_len]));
            rest = &tail[2..];
        } else {
            out.push('{');
            rest = &rest[at + 1..];
        }
    }
    out.push_str(rest);
    out
}

/// `formatWithMoneyFormat(minor, format)`.
pub fn format_with_money_format(minor: f64, format: &str) -> String {
    let major = minor / 100.0;
    let parts = |decimals: usize, thousands: &str, point: &str| -> String {
        let fixed = js_to_fixed(major.abs(), decimals);
        let mut it = fixed.split('.');
        let whole = it.next().filter(|s| !s.is_empty()).unwrap_or("0");
        let frac = it.next().unwrap_or("");
        let sign = if major < 0.0 { "-" } else { "" };
        let frac = if frac.is_empty() { String::new() } else { format!("{point}{frac}") };
        format!("{sign}{}{frac}", group_js(whole, thousands))
    };
    replace_placeholders(format, false, |name| match name {
        "amount" => parts(2, ",", "."),
        "amount_no_decimals" => parts(0, ",", "."),
        "amount_with_comma_separator" => parts(2, ".", ","),
        "amount_no_decimals_with_comma_separator" => parts(0, ".", ","),
        "amount_with_apostrophe_separator" => parts(2, "'", "."),
        "amount_no_decimals_with_space_separator" => parts(0, " ", "."),
        "amount_with_space_separator" => parts(2, " ", ","),
        _ => parts(2, ",", "."),
    })
}

/// ICU's digits for `x` with exactly `frac` decimals: shortest round-trip digits, then half-up.
/// Returns (negative, integer digits, fraction digits).
fn intl_digits(x: f64, frac: usize) -> (bool, String, String) {
    let neg = x.is_sign_negative();
    let a = x.abs();
    let (mut digits, point): (Vec<u8>, i64) = if a == 0.0 {
        (vec![0], 1)
    } else {
        let e = format!("{a:e}");
        let (mant, exp) = e.split_once('e').unwrap_or((&e, "0"));
        let ds: Vec<u8> = mant.bytes().filter(|b| b.is_ascii_digit()).map(|b| b - b'0').collect();
        (ds, exp.parse::<i64>().unwrap_or(0) + 1)
    };
    // Digits as integer part (point digits) + fraction; pad so both parts exist.
    let mut point = point;
    if point <= 0 {
        let mut pre = vec![0u8; (1 - point) as usize];
        pre.extend(digits);
        digits = pre;
        point = 1;
    }
    let need = point as usize + frac;
    if digits.len() < need {
        digits.resize(need, 0);
    }
    let round_up = digits.len() > need && digits[need] >= 5;
    digits.truncate(need);
    if round_up {
        let mut i = need;
        loop {
            if i == 0 {
                digits.insert(0, 1);
                point += 1;
                break;
            }
            i -= 1;
            if digits[i] == 9 {
                digits[i] = 0;
            } else {
                digits[i] += 1;
                break;
            }
        }
    }
    let p = point as usize;
    let mut int: String = digits[..p].iter().map(|d| (b'0' + d) as char).collect();
    let trimmed = int.trim_start_matches('0');
    int = if trimmed.is_empty() { "0".into() } else { trimmed.to_string() };
    let fr: String = digits[p..].iter().map(|d| (b'0' + d) as char).collect();
    (neg, int, fr)
}

fn group_digits(int: &str, indian: bool, sep: &str) -> String {
    let n = int.len();
    if n <= 3 {
        return int.to_string();
    }
    let (head, tail) = int.split_at(n - 3);
    let size = if indian { 2 } else { 3 };
    let mut groups: Vec<&str> = Vec::new();
    let mut end = head.len();
    while end > 0 {
        let start = end.saturating_sub(size);
        groups.push(&head[start..end]);
        end = start;
    }
    groups.reverse();
    groups.push(tail);
    groups.join(sep)
}

/// Infinity and NaN as `Intl.NumberFormat` writes them.
fn intl_special(x: f64) -> Option<&'static str> {
    if x.is_nan() {
        Some("NaN")
    } else if x.is_infinite() {
        Some("∞")
    } else {
        None
    }
}

/// `formatMoney(minor, currency)`: whole amounts without decimals, else the currency's own.
pub fn format_money(minor: f64, style: &CurrencyStyle) -> String {
    let major = minor / 10f64.powi(style.minor as i32);
    let frac = if major.fract() == 0.0 || !major.is_finite() { 0 } else { style.minor as usize };
    let (neg, int, fr) = intl_digits(major, frac);
    let body = match intl_special(major) {
        Some(s) => s.to_string(),
        None => {
            let g = group_digits(&int, style.indian, style.group);
            if fr.is_empty() { g } else { format!("{g}{}{fr}", style.point) }
        }
    };
    format!("{}{body}", if neg { style.neg } else { style.pos })
}

/// `formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })` in en-IN.
pub fn format_number_2(n: f64) -> String {
    let sign = if n.is_sign_negative() && !n.is_nan() { "-" } else { "" };
    if let Some(s) = intl_special(n) {
        return format!("{sign}{s}");
    }
    let (_, int, fr) = intl_digits(n, 2);
    format!("{sign}{}.{fr}", group_digits(&int, true, ","))
}

fn runtime<'a>(ctx: &'a Context<'_>) -> Result<&'a ThemeRuntime> {
    ctx.runtime::<ThemeRuntime>().ok_or_else(|| Error::render("Liquid render without a runtime"))
}

/// `Number(value ?? 0)`.
fn amount(v: &Value) -> f64 {
    match v {
        Value::Undefined | Value::Null => 0.0,
        _ => js_number(v),
    }
}

/// `money(rt, value)` in filter-values.ts.
pub fn money(rt: &ThemeRuntime, v: &Value) -> Result<String> {
    let paise = amount(v);
    if !paise.is_finite() {
        return Ok(String::new());
    }
    match rt.money_format.as_deref().filter(|f| !f.is_empty()) {
        Some(f) => Ok(format_with_money_format(paise, f)),
        None => {
            let style = currency_style(&rt.currency).ok_or_else(|| {
                Error::render("Cannot read properties of undefined (reading 'defaultLocale')")
            })?;
            Ok(format_money(js_round(paise), style))
        }
    }
}

pub fn register(e: &mut Engine) {
    e.register_filter("money", |ctx, v, _: &Args| Ok(Value::from(money(runtime(ctx)?, &v)?)));
    e.register_filter("money_with_currency", |ctx, v, _: &Args| {
        let rt = runtime(ctx)?;
        Ok(Value::from(format!("{} {}", money(rt, &v)?, rt.currency)))
    });
    e.register_filter("money_without_currency", |_, v, _: &Args| Ok(Value::from(format_number_2(amount(&v) / 100.0))));
    e.register_filter("money_without_trailing_zeros", |ctx, v, _: &Args| {
        let s = money(runtime(ctx)?, &v)?;
        Ok(Value::from(match s.strip_suffix(".00") {
            Some(t) => t.to_string(),
            None => s,
        }))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn to_fixed_ties_go_up() {
        assert_eq!(js_to_fixed(0.125, 2), "0.13");
        assert_eq!(js_to_fixed(2.5, 0), "3");
        assert_eq!(js_to_fixed(1.005, 2), "1.00");
        assert_eq!(js_to_fixed(0.0, 2), "0.00");
        assert_eq!(js_to_fixed(1e21, 2), "1e+21");
    }

    #[test]
    fn money_formats() {
        assert_eq!(format_with_money_format(123456789.0, "₹{{amount}}"), "₹1,234,567.89");
        assert_eq!(format_with_money_format(-5.0, "{{ amount_no_decimals }}"), "-0");
        assert_eq!(format_with_money_format(12345600.0, "{{amount_with_space_separator}}"), "123 456,00");
        let inr = currency_style("INR").unwrap();
        assert_eq!(format_money(12345678905.0, inr), "₹12,34,56,789.05");
        assert_eq!(format_money(-0.0, inr), "-₹0");
        assert_eq!(format_money(100000.0, inr), "₹1,000");
        assert_eq!(format_money(-12345678905.0, currency_style("CHF").unwrap()), "CHF-123'456'789.05");
        assert_eq!(format_money(123456789.0, currency_style("ZAR").unwrap()), "R\u{a0}1\u{a0}234\u{a0}567,89");
        assert_eq!(format_number_2(1e23), "1,00,00,00,00,00,00,00,00,00,00,000.00");
        assert_eq!(format_number_2(-0.001), "-0.00");
        assert_eq!(format_number_2(1.005), "1.01");
        assert_eq!(format_number_2(f64::NEG_INFINITY), "-∞");
    }
}
