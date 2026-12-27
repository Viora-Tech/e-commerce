//! The page data the Liquid path has, as MiniJinja values. Nothing is copied up front: a Liquid
//! object, list or drop (product, collection, cart, customer, menus...) is wrapped in `Lq`, and a
//! property is read through the very same `read_property` the Liquid engine uses when the
//! template asks for it, so lazy drops stay lazy and both engines see the same values.
//!
//! Printing follows Liquid: numbers as JavaScript writes them, a drop as its text (`to_js_string`
//! / `value_of`), `[object Object]` for a plain object. `{% if x %}` follows Jinja for lists (an
//! empty list is false) and Liquid for objects and drops (always true); nil, `""` and `false` are
//! false in both.

use crate::liquid::context::read_property;
use crate::liquid::value::{num_to_string, stringify, Literal, Obj, Value as LValue};
use minijinja::value::{Enumerator, Object, ObjectRepr, Value};
use std::fmt;
use std::sync::Arc;

/// A Liquid value seen from MiniJinja (objects, drops and lists; plain values are converted).
#[derive(Clone)]
pub struct Lq(pub LValue);

impl fmt::Debug for Lq {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.0)
    }
}

/// A Liquid number as MiniJinja shows it: whole numbers as integers (so `600` never prints
/// `600.0` and works as a loop count), others as floats.
pub fn num(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.0e15 {
        Value::from(n as i64)
    } else {
        Value::from(n)
    }
}

/// Liquid → MiniJinja.
pub fn to_mj(v: &LValue) -> Value {
    match v {
        LValue::Undefined => Value::UNDEFINED,
        LValue::Null | LValue::Lit(Literal::Nil) => Value::from(()),
        LValue::Lit(_) => Value::from(""),
        LValue::Bool(b) => Value::from(*b),
        LValue::Num(n) => num(*n),
        LValue::Str(s) => Value::from(s.clone()),
        // A drop that is a list for Liquid (`collections`, a menu's links...): a list here too, so
        // `for`, `length` and `.first(n)` work; names still read the drop (`collections.glass`).
        LValue::Drop(d) => match d.value_of() {
            Some(LValue::Array(items)) => Value::from_object(LqList { drop: v.clone(), items }),
            _ => Value::from_object(Lq(v.clone())),
        },
        LValue::Array(_) | LValue::Object(_) => Value::from_object(Lq(v.clone())),
    }
}

/// A Liquid drop whose value is a list (its items worked out once, when the template reads it).
pub struct LqList {
    pub drop: LValue,
    pub items: Arc<Vec<LValue>>,
}

impl fmt::Debug for LqList {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.drop)
    }
}

impl Object for LqList {
    fn repr(self: &Arc<Self>) -> ObjectRepr {
        ObjectRepr::Seq
    }

    fn get_value(self: &Arc<Self>, key: &Value) -> Option<Value> {
        if let Some(name) = key.as_str() {
            return match crate::liquid::context::read_property_str(&self.drop, name) {
                LValue::Undefined => None,
                other => Some(to_mj(&other)),
            };
        }
        let i = i64::try_from(key.clone()).ok()?;
        let i = if i < 0 { self.items.len() as i64 + i } else { i };
        self.items.get(usize::try_from(i).ok()?).map(to_mj)
    }

    fn enumerate(self: &Arc<Self>) -> Enumerator {
        Enumerator::Seq(self.items.len())
    }

    // The engine's methods (`.first(8)`, `.money()`...) answered here: MiniJinja would otherwise
    // build an "unknown method" error first and then ask the same callback.
    fn call_method(self: &Arc<Self>, state: &mut minijinja::State<'_, '_>, method: &str, args: &[Value]) -> Result<Value, minijinja::Error> {
        super::env::unknown_method(state, &Value::from_dyn_object(self.clone()), method, args)
    }

    fn render(self: &Arc<Self>, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&stringify(&self.drop))
    }
}

/// MiniJinja → Liquid (filter inputs and arguments). A wrapped Liquid value comes back as itself.
pub fn from_mj(v: &Value) -> LValue {
    use minijinja::value::ValueKind as K;
    if let Some(lq) = v.downcast_object_ref::<Lq>() {
        return lq.0.clone();
    }
    if let Some(list) = v.downcast_object_ref::<LqList>() {
        return list.drop.clone();
    }
    if let Some(img) = v.downcast_object_ref::<Link>() {
        return LValue::from(img.url.clone());
    }
    match v.kind() {
        K::Undefined => LValue::Undefined,
        K::None => LValue::Null,
        K::Bool => LValue::Bool(v.is_true()),
        K::Number => LValue::Num(f64::try_from(v.clone()).unwrap_or(f64::NAN)),
        K::String => LValue::from(v.as_str().unwrap_or("")),
        K::Bytes => LValue::from(v.to_string()),
        K::Seq | K::Iterable => LValue::from(v.try_iter().map(|it| it.map(|x| from_mj(&x)).collect::<Vec<_>>()).unwrap_or_default()),
        K::Map => {
            let mut o = Obj::new();
            if let Ok(keys) = v.try_iter() {
                for k in keys {
                    let val = v.get_item(&k).unwrap_or(Value::UNDEFINED);
                    o.insert(k.to_string(), from_mj(&val));
                }
            }
            LValue::from(o)
        }
        _ => LValue::from(v.to_string()),
    }
}

impl Object for Lq {
    fn repr(self: &Arc<Self>) -> ObjectRepr {
        match &self.0 {
            LValue::Array(_) => ObjectRepr::Seq,
            _ => ObjectRepr::Map,
        }
    }

    fn get_value(self: &Arc<Self>, key: &Value) -> Option<Value> {
        // A list item by position (every `for` step): the item straight from the list, as
        // `read_property` gives it (a negative position counts from the end).
        if let (LValue::Array(a), Some(i)) = (&self.0, key.as_i64()) {
            let i = if i < 0 { a.len() as i64 + i } else { i };
            return usize::try_from(i).ok().and_then(|i| a.get(i)).filter(|v| !matches!(v, LValue::Undefined)).map(to_mj);
        }
        // A name reads without copying the key (the hot path: `product.title`).
        let found = match key.as_str() {
            Some(s) => crate::liquid::context::read_property_str(&self.0, s),
            None => match i64::try_from(key.clone()) {
                Ok(i) => read_property(&self.0, &LValue::Num(i as f64)),
                Err(_) => return None,
            },
        };
        match found {
            LValue::Undefined => None,
            other => Some(to_mj(&other)),
        }
    }

    fn enumerate(self: &Arc<Self>) -> Enumerator {
        match &self.0 {
            LValue::Array(a) => Enumerator::Seq(a.len()),
            LValue::Object(o) => Enumerator::Values(o.keys().map(|k| Value::from(k.clone())).collect()),
            LValue::Drop(d) => Enumerator::Values(d.keys().into_iter().map(Value::from).collect()),
            _ => Enumerator::Empty,
        }
    }

    fn is_true(self: &Arc<Self>) -> bool {
        match &self.0 {
            LValue::Array(a) => !a.is_empty(),
            _ => true,
        }
    }

    // As `LqList::call_method`: `image.size(600)` without an error built first.
    fn call_method(self: &Arc<Self>, state: &mut minijinja::State<'_, '_>, method: &str, args: &[Value]) -> Result<Value, minijinja::Error> {
        super::env::unknown_method(state, &Value::from_dyn_object(self.clone()), method, args)
    }

    fn render(self: &Arc<Self>, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&stringify(&self.0))
    }
}

/// A `link` setting: prints as its URL; `.url`, `.label`; false when it has no URL.
#[derive(Debug)]
pub struct Link {
    pub url: String,
    pub label: String,
}

impl Object for Link {
    fn get_value(self: &Arc<Self>, key: &Value) -> Option<Value> {
        match key.as_str()? {
            "url" | "href" => Some(Value::from(self.url.clone())),
            "label" | "title" | "text" => Some(Value::from(self.label.clone())),
            _ => None,
        }
    }
    fn enumerate(self: &Arc<Self>) -> Enumerator {
        Enumerator::Str(&["url", "label"])
    }
    fn is_true(self: &Arc<Self>) -> bool {
        !self.url.is_empty()
    }
    fn render(self: &Arc<Self>, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.url)
    }
}

/// A number as Liquid prints it (`num_to_string`), for the output formatter.
pub fn print_number(v: &Value) -> Option<String> {
    if v.kind() != minijinja::value::ValueKind::Number {
        return None;
    }
    f64::try_from(v.clone()).ok().map(num_to_string)
}
