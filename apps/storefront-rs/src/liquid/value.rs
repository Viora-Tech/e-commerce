//! Values a template sees, with JavaScript's rules where LiquidJS leans on them: how a number
//! prints (`String(n)`), what is falsy, `==`, `<`, `Number(x)`, `String(x)`.
//! Parity target: LiquidJS 10.30 as `createThemeEngine` sets it up (`packages/core/src/theme-import/engine.ts`).

use indexmap::IndexMap;
use std::any::Any;
use std::fmt;
use std::sync::Arc;

/// An object's keys in JavaScript order: integer keys first (ascending), then insertion order.
///
/// Keys are hashed with foldhash (seeded per process): several times faster than the standard
/// SipHash for the short names templates read; the order is the map's own, never the hash's.
#[derive(Clone, Default)]
pub struct Obj(IndexMap<Arc<str>, Value, foldhash::fast::RandomState>);

impl Obj {
    pub fn new() -> Self {
        Obj(IndexMap::default())
    }
    pub fn get(&self, key: &str) -> Option<&Value> {
        self.0.get(key)
    }
    pub fn contains_key(&self, key: &str) -> bool {
        self.0.contains_key(key)
    }
    pub fn len(&self) -> usize {
        self.0.len()
    }
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
    pub fn iter(&self) -> impl Iterator<Item = (&Arc<str>, &Value)> {
        self.0.iter()
    }
    pub fn keys(&self) -> impl Iterator<Item = &Arc<str>> {
        self.0.keys()
    }
    /// `obj[key] = value` for a key given as `&str`: no new key string when the key is already
    /// there (loop variables set on every pass).
    pub fn set(&mut self, key: &str, value: Value) {
        if let Some(slot) = self.0.get_mut(key) {
            *slot = value;
            return;
        }
        self.insert(key, value);
    }
    /// `obj[key] = value`, keeping JavaScript's key order.
    pub fn insert(&mut self, key: impl Into<Arc<str>>, value: Value) {
        let key: Arc<str> = key.into();
        if let Some(slot) = self.0.get_mut(&key) {
            *slot = value;
            return;
        }
        if let Some(n) = array_index(&key) {
            // Integer keys sit before every other key, in ascending order.
            let at = self
                .0
                .keys()
                .position(|k| array_index(k).map_or(true, |m| m > n))
                .unwrap_or(self.0.len());
            self.0.shift_insert(at, key, value);
        } else {
            self.0.insert(key, value);
        }
    }
}

/// A canonical array index (`"0"`, `"12"`, not `"01"`), as JavaScript orders object keys.
fn array_index(key: &str) -> Option<u32> {
    if key.is_empty() || key.len() > 10 || (key.len() > 1 && key.starts_with('0')) {
        return None;
    }
    if !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    key.parse::<u64>().ok().filter(|n| *n < u32::MAX as u64).map(|n| n as u32)
}

impl FromIterator<(Arc<str>, Value)> for Obj {
    fn from_iter<T: IntoIterator<Item = (Arc<str>, Value)>>(iter: T) -> Self {
        let mut o = Obj::new();
        for (k, v) in iter {
            o.insert(k, v);
        }
        o
    }
}

/// LiquidJS's `nil`, `empty` and `blank` literals: drops that compare specially.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Literal {
    Nil,
    Empty,
    Blank,
}

/// An object the engine reads through code instead of data (Shopify's "drops"): resources
/// loaded on demand, `forloop`, image and colour objects. Extension point for the page-data
/// helpers.
pub trait Drop: Send + Sync + 'static {
    /// `drop.key`. `Value::Undefined` when the drop has nothing under that name
    /// (LiquidJS: property, getter, or `liquidMethodMissing`).
    fn get(&self, key: &str) -> Value;
    /// `valueOf()`: what output, filters and comparisons see. `None` keeps the drop itself,
    /// which prints as `[object Object]` like a plain JavaScript object.
    fn value_of(&self) -> Option<Value> {
        None
    }
    /// The drop's own enumerable keys (`for x in drop`, `size`, `json`).
    fn keys(&self) -> Vec<Arc<str>> {
        Vec::new()
    }
    /// `String(drop)` (JavaScript `toString()`): `None` prints `[object Object]`. Colours,
    /// images and a few others override it in TS.
    fn to_js_string(&self) -> Option<String> {
        None
    }
    /// A stable identity for `==` (LiquidJS compares objects by identity). Rust page data can
    /// build the same record twice in one request (a product in a section and in a menu); two
    /// drops of the same type with the same identity count as the same object, as the single TS
    /// instance would. `None`: identity is the `Arc` only.
    fn identity(&self) -> Option<Arc<str>> {
        None
    }
    fn as_any(&self) -> &dyn Any;
}

#[derive(Clone, Default)]
pub enum Value {
    #[default]
    Undefined,
    Null,
    Bool(bool),
    Num(f64),
    Str(Arc<str>),
    Array(Arc<Vec<Value>>),
    Object(Arc<Obj>),
    Lit(Literal),
    Drop(Arc<dyn Drop>),
}

impl fmt::Debug for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Value::Undefined => write!(f, "undefined"),
            Value::Null => write!(f, "null"),
            Value::Bool(b) => write!(f, "{b}"),
            Value::Num(n) => write!(f, "{}", num_to_string(*n)),
            Value::Str(s) => write!(f, "{s:?}"),
            Value::Array(a) => f.debug_list().entries(a.iter()).finish(),
            Value::Object(o) => f.debug_map().entries(o.iter()).finish(),
            Value::Lit(l) => write!(f, "{l:?}"),
            Value::Drop(_) => write!(f, "<drop>"),
        }
    }
}

impl From<&str> for Value {
    fn from(s: &str) -> Self {
        Value::Str(Arc::from(s))
    }
}
impl From<String> for Value {
    fn from(s: String) -> Self {
        Value::Str(Arc::from(s))
    }
}
impl From<f64> for Value {
    fn from(n: f64) -> Self {
        Value::Num(n)
    }
}
impl From<bool> for Value {
    fn from(b: bool) -> Self {
        Value::Bool(b)
    }
}
impl From<Vec<Value>> for Value {
    fn from(v: Vec<Value>) -> Self {
        Value::Array(Arc::new(v))
    }
}
impl From<Obj> for Value {
    fn from(o: Obj) -> Self {
        Value::Object(Arc::new(o))
    }
}

impl Value {
    pub fn str(s: impl AsRef<str>) -> Value {
        Value::Str(Arc::from(s.as_ref()))
    }
    pub fn is_nil(&self) -> bool {
        matches!(self, Value::Undefined | Value::Null)
    }
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(s) => Some(s),
            _ => None,
        }
    }
    /// JavaScript `typeof v === 'object' && v !== null` (arrays, objects, drops, literals).
    pub fn is_object_like(&self) -> bool {
        matches!(self, Value::Array(_) | Value::Object(_) | Value::Lit(_) | Value::Drop(_))
    }
}

/// One shared `""` so `to_value(empty)` / `to_value(blank)` do not allocate.
pub fn empty_str() -> Value {
    static EMPTY: std::sync::LazyLock<Arc<str>> = std::sync::LazyLock::new(|| Arc::from(""));
    Value::Str(EMPTY.clone())
}

/// LiquidJS `toValue`: a drop becomes its `valueOf()`.
pub fn to_value(v: &Value) -> Value {
    match v {
        Value::Lit(Literal::Nil) => Value::Null,
        Value::Lit(_) => empty_str(),
        Value::Drop(d) => d.value_of().unwrap_or_else(|| v.clone()),
        _ => v.clone(),
    }
}

/// `stringify(v)` appended to `out` without a temporary string for the common cases.
pub fn stringify_into(out: &mut String, v: &Value) {
    match v {
        Value::Str(s) => out.push_str(s),
        Value::Undefined | Value::Null | Value::Lit(_) => {}
        Value::Num(n) => push_num(out, *n),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Array(a) => {
            for x in a.iter() {
                stringify_into(out, x);
            }
        }
        _ => out.push_str(&stringify(v)),
    }
}

/// `num_to_string(n)` appended to `out`; whole numbers skip the general digit routine.
fn push_num(out: &mut String, n: f64) {
    if let Some(i) = small_int(n) {
        use std::fmt::Write;
        let _ = write!(out, "{i}");
    } else {
        out.push_str(&num_to_string(n));
    }
}

/// `n` as an integer when JavaScript would print it as plain digits (|n| < 1e15, no fraction,
/// not -0, which prints "0" either way).
fn small_int(n: f64) -> Option<i64> {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        Some(n as i64)
    } else {
        None
    }
}

/// LiquidJS `stringify`: what `{{ v }}` prints.
pub fn stringify(v: &Value) -> String {
    let v = to_value(v);
    match &v {
        Value::Str(s) => s.to_string(),
        Value::Undefined | Value::Null => String::new(),
        Value::Array(a) => a.iter().map(stringify).collect(),
        _ => js_string(&v),
    }
}

/// JavaScript `String(v)`.
pub fn js_string(v: &Value) -> String {
    match v {
        Value::Undefined => "undefined".into(),
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Num(n) => num_to_string(*n),
        Value::Str(s) => s.to_string(),
        Value::Array(a) => a
            .iter()
            .map(|x| if x.is_nil() { String::new() } else { js_string(x) })
            .collect::<Vec<_>>()
            .join(","),
        // `String(drop)` calls toString, not valueOf: a plain object prints its tag.
        Value::Drop(d) => d.to_js_string().unwrap_or_else(|| "[object Object]".into()),
        Value::Object(_) | Value::Lit(_) => "[object Object]".into(),
    }
}

/// JavaScript `Number::toString(10)`.
pub fn num_to_string(n: f64) -> String {
    if let Some(i) = small_int(n) {
        return i.to_string();
    }
    if n.is_nan() {
        return "NaN".into();
    }
    if n == 0.0 {
        return "0".into();
    }
    if n.is_infinite() {
        return if n > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if n < 0.0 {
        return format!("-{}", num_to_string(-n));
    }
    // Shortest round-trip digits `s` and exponent `n` so that the value is 0.s × 10^n.
    let e = format!("{n:e}");
    let (mant, exp) = e.split_once('e').unwrap_or((&e, "0"));
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let point = exp.parse::<i32>().unwrap_or(0) + 1;
    if k <= point && point <= 21 {
        let mut s = digits;
        s.extend(std::iter::repeat('0').take((point - k) as usize));
        s
    } else if 0 < point && point <= 21 {
        format!("{}.{}", &digits[..point as usize], &digits[point as usize..])
    } else if -6 < point && point <= 0 {
        format!("0.{}{}", "0".repeat((-point) as usize), digits)
    } else {
        let sign = if point - 1 < 0 { '-' } else { '+' };
        let ex = (point - 1).abs();
        if k == 1 {
            format!("{digits}e{sign}{ex}")
        } else {
            format!("{}.{}e{sign}{ex}", &digits[..1], &digits[1..])
        }
    }
}

/// JavaScript whitespace for `trim()` and `\s`.
pub fn js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}'
            | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

/// JavaScript `Number(string)`.
pub fn str_to_number(s: &str) -> f64 {
    let t = s.trim_matches(js_space);
    if t.is_empty() {
        return 0.0;
    }
    let radix = |p: &str, r: u32| -> f64 {
        if p.is_empty() {
            return f64::NAN;
        }
        u128::from_str_radix(p, r).map(|v| v as f64).unwrap_or(f64::NAN)
    };
    match t.get(..2) {
        Some("0x") | Some("0X") => return radix(&t[2..], 16),
        Some("0o") | Some("0O") => return radix(&t[2..], 8),
        Some("0b") | Some("0B") => return radix(&t[2..], 2),
        _ => {}
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let ok = t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-'));
    if !ok {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// JavaScript `Number(v)`.
pub fn js_number(v: &Value) -> f64 {
    match v {
        Value::Undefined => f64::NAN,
        Value::Null => 0.0,
        Value::Bool(b) => *b as u8 as f64,
        Value::Num(n) => *n,
        Value::Str(s) => str_to_number(s),
        Value::Array(_) => str_to_number(&js_string(v)),
        Value::Lit(_) => js_number(&to_value(v)),
        Value::Drop(d) => match d.value_of() {
            Some(p) if !p.is_object_like() => js_number(&p),
            _ => f64::NAN,
        },
        Value::Object(_) => f64::NAN,
    }
}

/// LiquidJS `toNumber`: `+toValue(v) || 0`.
pub fn to_number(v: &Value) -> f64 {
    let n = js_number(&to_value(v));
    if n.is_nan() {
        0.0
    } else {
        n
    }
}

/// LiquidJS `isFalsy` with `jsTruthy: false`: only false, nil and undefined.
pub fn is_falsy(v: &Value) -> bool {
    match v {
        Value::Bool(false) | Value::Undefined | Value::Null | Value::Lit(Literal::Nil) => true,
        Value::Drop(_) => matches!(to_value(v), Value::Bool(false) | Value::Undefined | Value::Null),
        _ => false,
    }
}

pub fn is_truthy(v: &Value) -> bool {
    !is_falsy(v)
}

/// JavaScript `===` (objects by identity).
pub fn strict_equals(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Undefined, Value::Undefined) | (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Num(x), Value::Num(y)) => x == y,
        (Value::Str(x), Value::Str(y)) => x == y,
        (Value::Array(x), Value::Array(y)) => Arc::ptr_eq(x, y),
        (Value::Object(x), Value::Object(y)) => Arc::ptr_eq(x, y),
        (Value::Lit(x), Value::Lit(y)) => x == y,
        (Value::Drop(x), Value::Drop(y)) => Arc::ptr_eq(x, y),
        _ => false,
    }
}

/// SameValueZero (`Set`, `includes`).
pub fn same_value_zero(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Num(x), Value::Num(y)) if x.is_nan() && y.is_nan() => true,
        _ => strict_equals(a, b),
    }
}

/// `Comparable.equals` of the `nil` / `empty` / `blank` literals.
fn literal_equals(lit: Literal, other: &Value) -> bool {
    match lit {
        Literal::Nil => to_value(other).is_nil(),
        Literal::Empty => empty_equals(other),
        Literal::Blank => {
            if matches!(other, Value::Bool(false)) || to_value(other).is_nil() {
                return true;
            }
            if let Value::Str(s) = other {
                return s.chars().all(js_space_regex);
            }
            empty_equals(other)
        }
    }
}

/// `/^\s*$/`.
fn js_space_regex(c: char) -> bool {
    js_space(c)
}

fn empty_equals(other: &Value) -> bool {
    if matches!(other, Value::Lit(Literal::Empty) | Value::Lit(Literal::Blank)) {
        return false;
    }
    match to_value(other) {
        Value::Str(s) => s.is_empty(),
        Value::Array(a) => a.is_empty(),
        Value::Object(o) => o.is_empty(),
        Value::Drop(d) => d.keys().is_empty(),
        Value::Lit(_) => true,
        _ => false,
    }
}

/// LiquidJS `equals`: the `==` operator, `case`/`when`, `where`.
pub fn liquid_equals(lhs: &Value, rhs: &Value) -> bool {
    if let Value::Lit(l) = lhs {
        return literal_equals(*l, rhs);
    }
    if let Value::Lit(r) = rhs {
        return literal_equals(*r, lhs);
    }
    let l = to_value(lhs);
    let r = to_value(rhs);
    if let Value::Array(a) = &l {
        return match &r {
            Value::Array(b) => a.len() == b.len() && a.iter().zip(b.iter()).all(|(x, y)| liquid_equals(x, y)),
            _ => false,
        };
    }
    if let (Value::Object(a), Value::Object(b)) = (&l, &r) {
        // JavaScript compares objects by identity. In TS one record is one object
        // (`variant == product.selected_or_first_available_variant` is true because both are the
        // same `VariantDrop`). Rust page data may hold the same record as two copies, so a copy
        // counts as the same object when it carries the same `id` and the same fields. Objects
        // without an `id` (blocks' settings, plain hashes) stay identity-only, like TS.
        return Arc::ptr_eq(a, b) || same_record(a, b);
    }
    if let (Value::Drop(a), Value::Drop(b)) = (&l, &r) {
        return same_drop(a, b);
    }
    strict_equals(&l, &r)
}

/// One drop, or two drops of the same type with the same [`Drop::identity`].
fn same_drop(a: &Arc<dyn Drop>, b: &Arc<dyn Drop>) -> bool {
    if Arc::ptr_eq(a, b) {
        return true;
    }
    match (a.identity(), b.identity()) {
        (Some(x), Some(y)) => x == y && a.as_any().type_id() == b.as_any().type_id(),
        _ => false,
    }
}

/// Two copies of one record: both carry a non-empty `id`, the ids are equal, and every field is.
fn same_record(a: &Obj, b: &Obj) -> bool {
    let id_of = |o: &Obj| match o.get("id") {
        Some(v @ (Value::Num(_) | Value::Str(_))) if !matches!(v, Value::Str(s) if s.is_empty()) => Some(v.clone()),
        _ => None,
    };
    match (id_of(a), id_of(b)) {
        (Some(x), Some(y)) => {
            strict_equals(&x, &y)
                && a.len() == b.len()
                && a.iter().all(|(k, v)| b.get(k).map_or(false, |w| deep_equal(v, w)))
        }
        _ => false,
    }
}

/// Same shape and values all the way down.
pub fn deep_equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            Arc::ptr_eq(x, y)
                || (x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).map_or(false, |w| deep_equal(v, w))))
        }
        (Value::Array(x), Value::Array(y)) => {
            Arc::ptr_eq(x, y) || (x.len() == y.len() && x.iter().zip(y.iter()).all(|(v, w)| deep_equal(v, w)))
        }
        (Value::Drop(x), Value::Drop(y)) => same_drop(x, y),
        _ => strict_equals(a, b),
    }
}

/// JavaScript `ToPrimitive` for the relational operators.
fn to_primitive(v: &Value) -> Value {
    match v {
        Value::Array(_) | Value::Object(_) | Value::Lit(_) => Value::from(js_string(v)),
        Value::Drop(d) => match d.value_of() {
            Some(p) if !p.is_object_like() => p,
            _ => Value::from("[object Object]"),
        },
        _ => v.clone(),
    }
}

/// JavaScript `a < b` (`Some(true)`), `a >= b` is `Some(false)`; `None` when either side is NaN.
pub fn js_less(a: &Value, b: &Value) -> Option<bool> {
    let pa = to_primitive(a);
    let pb = to_primitive(b);
    if let (Value::Str(x), Value::Str(y)) = (&pa, &pb) {
        let xs: Vec<u16> = x.encode_utf16().collect();
        let ys: Vec<u16> = y.encode_utf16().collect();
        return Some(xs < ys);
    }
    let x = js_number(&pa);
    let y = js_number(&pb);
    if x.is_nan() || y.is_nan() {
        None
    } else {
        Some(x < y)
    }
}

pub enum Rel {
    Gt,
    Lt,
    Ge,
    Le,
}

/// The `>`, `<`, `>=`, `<=` operators: `nil`/`empty`/`blank` never compare, else JavaScript.
pub fn liquid_compare(op: Rel, l: &Value, r: &Value) -> bool {
    if matches!(l, Value::Lit(_)) || matches!(r, Value::Lit(_)) {
        return false;
    }
    let l = to_value(l);
    let r = to_value(r);
    match op {
        Rel::Lt => js_less(&l, &r) == Some(true),
        Rel::Gt => js_less(&r, &l) == Some(true),
        Rel::Le => js_less(&r, &l) == Some(false),
        Rel::Ge => js_less(&l, &r) == Some(false),
    }
}

/// UTF-16 length, as JavaScript's `.length`.
pub fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// JavaScript `s.slice(start, end)` in UTF-16 units (indices already clamped by the caller).
pub fn utf16_slice(s: &str, start: usize, end: usize) -> String {
    if s.is_ascii() {
        let end = end.min(s.len());
        return if start >= end { String::new() } else { s[start..end].to_string() };
    }
    let units: Vec<u16> = s.encode_utf16().collect();
    let end = end.min(units.len());
    if start >= end {
        return String::new();
    }
    String::from_utf16_lossy(&units[start..end])
}

/// JavaScript's relative index rules for `slice(start, end)`: negative counts from the end.
pub fn js_rel_index(i: f64, len: usize) -> usize {
    let len_f = len as f64;
    let i = if i.is_nan() { 0.0 } else { i.trunc() };
    if i < 0.0 {
        (len_f + i).max(0.0) as usize
    } else {
        i.min(len_f) as usize
    }
}

/// JavaScript `a + b` (numbers add, anything with a string concatenates).
pub fn js_plus(a: &Value, b: &Value) -> Value {
    let pa = to_primitive(a);
    let pb = to_primitive(b);
    if matches!(pa, Value::Str(_)) || matches!(pb, Value::Str(_)) {
        return Value::from(format!("{}{}", js_string(&pa), js_string(&pb)));
    }
    Value::Num(js_number(&pa) + js_number(&pb))
}

/// LiquidJS `toEnumerable`: what `for` walks.
pub fn to_enumerable(v: &Value) -> Vec<Value> {
    match to_value(v) {
        Value::Array(a) => a.as_ref().clone(),
        Value::Str(s) if !s.is_empty() => vec![Value::Str(s)],
        Value::Object(o) => o
            .iter()
            .map(|(k, v)| Value::from(vec![Value::Str(k.clone()), v.clone()]))
            .collect(),
        Value::Drop(d) => d
            .keys()
            .into_iter()
            .map(|k| {
                let v = d.get(&k);
                Value::from(vec![Value::Str(k), v])
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// LiquidJS `toArray`: a list stays, nil is empty, anything else is a list of one.
pub fn to_array(v: &Value) -> Vec<Value> {
    match to_value(v) {
        Value::Undefined | Value::Null => Vec::new(),
        Value::Array(a) => a.as_ref().clone(),
        other => vec![other],
    }
}

/// The object key a value names (`obj[1]` reads `"1"`).
pub fn key_string(v: &Value) -> String {
    js_string(&to_value(v))
}

/// `key_string` borrowed when the key is already a string (almost every property read).
pub fn key_str(v: &Value) -> std::borrow::Cow<'_, str> {
    match v {
        Value::Str(s) => std::borrow::Cow::Borrowed(s),
        other => std::borrow::Cow::Owned(key_string(other)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(pairs: &[(&str, Value)]) -> Value {
        Value::from(pairs.iter().map(|(k, v)| (Arc::<str>::from(*k), v.clone())).collect::<Obj>())
    }

    #[test]
    fn objects_equal_by_identity_or_same_record() {
        let v1 = rec(&[("id", Value::from(11.0)), ("title", Value::str("Black"))]);
        let copy = rec(&[("id", Value::from(11.0)), ("title", Value::str("Black"))]);
        let other = rec(&[("id", Value::from(12.0)), ("title", Value::str("Black"))]);
        let changed = rec(&[("id", Value::from(11.0)), ("title", Value::str("White"))]);
        assert!(liquid_equals(&v1, &v1.clone()));
        assert!(liquid_equals(&v1, &copy), "a copy of one record is the same object");
        assert!(!liquid_equals(&v1, &other));
        assert!(!liquid_equals(&v1, &changed));
        // No id: identity only, like JavaScript.
        let a = rec(&[("x", Value::from(1.0))]);
        let b = rec(&[("x", Value::from(1.0))]);
        assert!(liquid_equals(&a, &a.clone()));
        assert!(!liquid_equals(&a, &b));
    }

    struct Rec(&'static str);
    impl Drop for Rec {
        fn get(&self, _: &str) -> Value {
            Value::Undefined
        }
        fn identity(&self) -> Option<Arc<str>> {
            Some(self.0.into())
        }
        fn as_any(&self) -> &dyn Any {
            self
        }
    }

    #[test]
    fn drops_equal_by_identity() {
        let a = Value::Drop(Arc::new(Rec("p1")));
        let b = Value::Drop(Arc::new(Rec("p1")));
        let c = Value::Drop(Arc::new(Rec("p2")));
        assert!(liquid_equals(&a, &b));
        assert!(!liquid_equals(&a, &c));
    }
    #[test]
    fn numbers_print_like_javascript() {
        let cases = [
            (1.0, "1"),
            (1.5, "1.5"),
            (0.1 + 0.2, "0.30000000000000004"),
            (10.0 / 3.0, "3.3333333333333335"),
            (1e21, "1e+21"),
            (1e-7, "1e-7"),
            (0.000001, "0.000001"),
            (123456789012345680000.0, "123456789012345680000"),
            (-2.5, "-2.5"),
            (1.2345e-9, "1.2345e-9"),
        ];
        for (n, s) in cases {
            assert_eq!(num_to_string(n), s);
        }
    }
}
