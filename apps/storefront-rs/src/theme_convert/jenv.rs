//! The MiniJinja side of the check: the section engine's own environment (`jinja::env::base`,
//! escaping, trimming, filter bridge) plus what converted Shopify sections need that it does not
//! have yet (asked of the engine in the handoff notes):
//!
//! - `shopify_form(kind, object, attrs...)` for `{% call(form) shopify_form(...) %}` (Liquid's
//!   `{% form %}`: same `<form>` tag, hidden inputs and inner `form` object);
//! - `script_nonce()` printed after every `<script` in the markup (what `nonce_theme_scripts`
//!   adds to Liquid files);
//! - Liquid printing: `true`/`false`, nothing for nil (also through `| safe`), and Liquid's
//!   `split` (trailing empty items dropped).

use crate::jinja::env::{RenderRt, RT_KEY};
use crate::jinja::values::{from_mj, to_mj};
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::tags::form::{escape_attr_value, str_liquid, CART_ADD, CONTACT, FORM_UNAVAILABLE, LOCALIZATION, NEWSLETTER};
use crate::liquid::tags::shopify::escape_attr;
use crate::liquid::filters::html::escape;
use crate::liquid::value::{stringify, Obj, Value as LValue};
use minijinja::value::{Object, Value};
use minijinja::{Environment, Error, State};
use regex::Regex;
use std::sync::{Arc, OnceLock};

fn rt_runtime(state: &State) -> Option<Arc<dyn std::any::Any + Send + Sync>> {
    let v = state.lookup(RT_KEY)?;
    v.downcast_object_ref::<RenderRt>().and_then(|r| r.runtime.clone())
}

fn theme_rt(state: &State) -> Option<ThemeRuntime> {
    let r = rt_runtime(state)?;
    r.downcast_ref::<ThemeRuntime>().map(|t| ThemeRuntime {
        nonce: t.nonce.clone(),
        posted_form: t.posted_form.clone(),
        forms_available: t.forms_available,
        ..Default::default()
    })
}

fn form_action(kind: &str) -> (&'static str, &'static str) {
    match kind {
        "product" => (CART_ADD, "post"),
        "customer" => (NEWSLETTER, "post"),
        "contact" => (CONTACT, "post"),
        "localization" | "currency" => (LOCALIZATION, "post"),
        "cart" => ("/cart", "post"),
        "customer_login" | "create_customer" | "guest_login" | "recover_customer_password" | "reset_customer_password" | "activate_customer_password" => {
            ("/account/login", "get")
        }
        "customer_address" => ("/account/addresses", "get"),
        "storefront_password" => ("/", "get"),
        _ => ("#", "get"),
    }
}

fn object_id(v: &LValue) -> Option<LValue> {
    match v {
        LValue::Object(o) => o.get("id").cloned(),
        LValue::Drop(d) => {
            let id = d.get("id");
            if matches!(id, LValue::Undefined) && !d.keys().iter().any(|k| &**k == "id") {
                None
            } else {
                Some(id)
            }
        }
        _ => None,
    }
}

/// `{% form %}` as a function a `{% call(form) %}` block calls (port of `tags/form.rs`).
fn shopify_form(state: &mut State, args: &[Value]) -> Result<Value, Error> {
    let mut pos = Vec::new();
    let mut attrs_in: Vec<(String, Value)> = Vec::new();
    let mut caller: Option<Value> = None;
    for a in args.iter() {
        if a.is_kwargs() {
            for k in a.try_iter()? {
                let key = k.as_str().unwrap_or("").to_string();
                let val = a.get_item(&k).unwrap_or(Value::UNDEFINED);
                if key == "caller" {
                    caller = Some(val);
                } else {
                    attrs_in.push((key, val));
                }
            }
        } else {
            pos.push(a.clone());
        }
    }
    let kind = pos.first().map(|v| str_liquid(&from_mj(v))).unwrap_or_default();
    let object = pos.get(1).map(from_mj).unwrap_or(LValue::Null);
    let rt = theme_rt(state);
    let (posted_form, forms_available) = match &rt {
        Some(r) => (r.posted_form.clone(), r.forms_available),
        None => (None, None),
    };
    if kind == "contact" && forms_available == Some(false) {
        return Ok(Value::from_safe_string(FORM_UNAVAILABLE.to_string()));
    }
    let (action, method) = form_action(&kind);
    let mut attrs = Obj::new();
    attrs.insert("method", LValue::from(method));
    attrs.insert("action", LValue::from(action));
    attrs.insert("accept-charset", LValue::from("UTF-8"));
    let mut hash = Obj::new();
    for (k, v) in &attrs_in {
        let lv = from_mj(v);
        hash.insert(k.as_str(), lv.clone());
        if k == "return_to" || matches!(lv, LValue::Undefined | LValue::Null | LValue::Bool(false)) {
            continue;
        }
        attrs.insert(k.as_str(), lv);
    }
    if kind == "product" {
        attrs.insert("enctype", LValue::from("multipart/form-data"));
    }
    let posted = posted_form.as_deref() == Some(kind.as_str());
    let failed = posted_form.as_deref() == Some(format!("{kind}_error").as_str());
    let mut form = Obj::new();
    form.insert(
        "id",
        match hash.get("id") {
            Some(v) if !v.is_nil() => v.clone(),
            _ => LValue::from(format!("{kind}_form")),
        },
    );
    form.insert("errors", if failed { LValue::from(vec![LValue::from("form")]) } else { LValue::Null });
    form.insert("email", LValue::from(""));
    form.insert("body", LValue::from(""));
    form.insert("name", LValue::from(""));
    form.insert("posted_successfully?", LValue::Bool(posted));
    form.insert("posted_successfully", LValue::Bool(posted));
    form.insert("set_as_default_checkbox", LValue::from(""));
    let mut hidden = format!(
        "<input type=\"hidden\" name=\"form_type\" value=\"{}\" /><input type=\"hidden\" name=\"utf8\" value=\"✓\" />",
        escape_attr(&kind)
    );
    if kind == "product" {
        if let Some(id) = object_id(&object) {
            hidden.push_str(&format!("<input type=\"hidden\" name=\"product-id\" value=\"{}\" />", escape_attr_value(&id)));
        }
    }
    if let Some(LValue::Str(to)) = hash.get("return_to") {
        hidden.push_str(&format!("<input type=\"hidden\" name=\"return_to\" value=\"{}\" />", escape_attr(to)));
    }
    if kind == "contact" {
        hidden.push_str("<div hidden aria-hidden=\"true\"><input type=\"text\" name=\"contact_website\" tabindex=\"-1\" autocomplete=\"off\" value=\"\" /></div>");
    }
    let inner = match caller {
        Some(c) => c.call(state, &[to_mj(&LValue::from(form))])?.to_string(),
        None => String::new(),
    };
    let attr_text = attrs
        .iter()
        .map(|(k, v)| match v {
            LValue::Bool(true) => k.to_string(),
            _ => format!("{k}=\"{}\"", escape_attr(&str_liquid(v))),
        })
        .collect::<Vec<_>>()
        .join(" ");
    Ok(Value::from_safe_string(format!("<form {attr_text}>{hidden}{inner}</form>")))
}

/// `shopify_form` is an object so its call gets the `&mut State` that calling `caller` needs.
#[derive(Debug)]
struct FormFn;

impl Object for FormFn {
    fn call(self: &Arc<Self>, state: &mut State<'_, '_>, args: &[Value]) -> Result<Value, Error> {
        shopify_form(state, args)
    }
}

/// Adds what converted Shopify sections need and the section engine does not have yet:
/// `shopify_form` (Liquid's `{% form %}`) and `script_nonce()`. The `blank` / `empty` / `nil`
/// tests are the engine's own (`jinja::env`), so the check tests what production runs.
pub fn add_helpers(env: &mut Environment<'static>) {
    // Liquid prints `true`/`false` and nothing for nil, also through `| safe`; the engine's
    // formatter prints MiniJinja's `True`/`None` (asked of the engine in the handoff note).
    env.set_formatter(|out, state, v| {
        if v.is_undefined() || v.is_none() {
            return Ok(());
        }
        if v.is_safe() {
            return write!(out, "{v}").map_err(Error::from);
        }
        let text = match v.as_str() {
            Some(s) => s.to_string(),
            None => stringify(&from_mj(v)),
        };
        let shown = if matches!(state.auto_escape(), minijinja::AutoEscape::None) { text } else { escape(&text) };
        out.write_str(&shown).map_err(Error::from)
    });
    // Liquid's `split`: trailing empty items dropped (`"" | split(",")` is empty), `""` splits
    // into characters.
    env.add_filter("split", |v: Value, sep: Option<String>| -> Value {
        let text = match v.as_str() {
            Some(s) => s.to_string(),
            None => stringify(&from_mj(&v)),
        };
        let mut items: Vec<String> = match sep.as_deref() {
            None => text.split_whitespace().map(str::to_string).collect(),
            Some("") => text.chars().map(|c| c.to_string()).collect(),
            Some(sep) => text.split(sep).map(str::to_string).collect(),
        };
        while items.last().is_some_and(|s| s.is_empty()) {
            items.pop();
        }
        Value::from(items)
    });
    env.add_filter("safe", |v: Value| -> Value {
        if v.is_safe() {
            return v;
        }
        let text = match v.as_str() {
            Some(s) => s.to_string(),
            None => stringify(&from_mj(&v)),
        };
        Value::from_safe_string(text)
    });
    env.add_global("shopify_form", Value::from_object(FormFn));
    env.add_function("script_nonce", |state: &State| -> Value {
        let nonce = theme_rt(state).map(|r| r.nonce).unwrap_or_default();
        if nonce.is_empty() {
            Value::from_safe_string(String::new())
        } else {
            Value::from_safe_string(format!(" nonce=\"{}\"", escape_attr(&nonce)))
        }
    });
}

fn script_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)<script(?-u:\b)").expect("script"))
}

/// Every `<script` in the markup (not inside tags, comments or `{% raw %}`) gets
/// `{{ script_nonce() }}`, as `nonce_theme_scripts` does for Liquid files.
pub fn nonce_scripts(src: &str) -> String {
    let mut out = String::with_capacity(src.len() + 64);
    let mut at = 0;
    let markup = |t: &str| script_re().replace_all(t, |c: &regex::Captures| format!("{}{{{{ script_nonce() }}}}", &c[0])).into_owned();
    while at < src.len() {
        let next = ["{%", "{{", "{#"].iter().filter_map(|d| src[at..].find(d).map(|i| (i + at, *d))).min_by_key(|x| x.0);
        let Some((open, d)) = next else { break };
        out.push_str(&markup(&src[at..open]));
        let close = match d {
            "{%" => "%}",
            "{{" => "}}",
            _ => "#}",
        };
        let mut end = src[open + 2..].find(close).map(|i| i + open + 2 + 2).unwrap_or(src.len());
        let tag = &src[open..end];
        if d == "{%" && tag.trim_start_matches(['{', '%', '-', '+']).trim_start().starts_with("raw") && !tag.contains("endraw") {
            if let Some(e) = src[end..].find("endraw") {
                end = src[end + e..].find("%}").map(|i| end + e + i + 2).unwrap_or(src.len());
            }
        }
        out.push_str(&src[open..end]);
        at = end;
    }
    if at < src.len() {
        out.push_str(&markup(&src[at..]));
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn with_undefined_hides_caller_name() {
        let mut env = crate::jinja::env::base().clone();
        env.add_template("p", "[{{ v }}]{% if v is nil %}nil{% endif %}{{ v.x }}").unwrap();
        env.add_template("s", "{% set v = 1 %}{% with v=nothing %}{% include 'p' %}{% endwith %}|{% set ns = namespace() %}{% for i in [1,2] %}{% set ns.a = i %}{% endfor %}{{ ns.a }}").unwrap();
        let out = env.get_template("s").unwrap().render(minijinja::context! {}).unwrap();
        assert_eq!(out, "[]nil|2");
        env.add_template("b", "{{ true | safe }}|{{ true }}|{{ 1.5 | safe }}|{{ none | safe }}").unwrap();
        let out = env.get_template("b").unwrap().render(minijinja::context! {}).unwrap();
        assert_eq!(out, "True|True|1.5|None", "the engine as it is");
        super::add_helpers(&mut env);
        let out = env.get_template("b").unwrap().render(minijinja::context! {}).unwrap();
        assert_eq!(out, "true|true|1.5|");
    }
}
