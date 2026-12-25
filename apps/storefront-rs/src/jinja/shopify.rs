//! What converted Shopify sections need from the engine, printed exactly as the Liquid path
//! prints it (`src/theme_convert` checks this byte for byte):
//!
//! - `{% call(form) shopify_form("product", product, id="x") %}…{% endcall %}`: Liquid's
//!   `{% form %}` (same `<form>` tag, hidden inputs, and the inner `form` object);
//! - `script_nonce()`: the page's CSP nonce attribute. `nonce_scripts` writes it after every
//!   `<script` of a `.section` / `.part` when the theme is built, as `nonce_theme_scripts` does
//!   for Liquid files;
//! - `{% with paginate = shopify_paginate(list, 12) %}`: Liquid's `{% paginate list by 12 %}`;
//! - `html_escape`: Liquid's `escape` (escapes even safe text; the result is safe);
//! - `split` like Liquid: trailing empty items dropped, `"" | split(",")` is empty;
//! - `replace` like Liquid: its arguments are plain text; safe text stays safe;
//! - `safe` prints like Liquid too (`true`, nothing for nil).

use super::values::{from_mj, to_mj};
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::tags::form::{escape_attr_value, str_liquid, CART_ADD, CONTACT, FORM_UNAVAILABLE, LOCALIZATION, NEWSLETTER};
use crate::liquid::tags::shopify::escape_attr;
use crate::liquid::value::{stringify, Obj, Value as LValue};
use minijinja::value::{Object, Value};
use minijinja::{Environment, Error, State};
use regex::Regex;
use std::sync::{Arc, OnceLock};

fn rt_runtime(state: &State) -> Option<Arc<dyn std::any::Any + Send + Sync>> {
    super::env::current_rt(state).and_then(|r| r.runtime.clone())
}

/// The hidden local holding the section exactly as the Liquid path builds it (`content_for`
/// hands it to the theme blocks).
pub const SECTION_KEY: &str = "__koomerce_section";

/// Shopify's resources a theme block's `closest` reads (`CLOSEST_RESOURCES` in the Liquid tag).
const CLOSEST_RESOURCES: [&str; 5] = ["product", "collection", "article", "blog", "page"];

/// `{% render block %}` on an app block: our app's slot, as the Liquid render hook prints it;
/// nothing for anything else.
fn app_block(state: &State, block: Value) -> Value {
    let b = from_mj(&block);
    if !crate::liquid::theme::app_blocks::is_liquid_app_block(&b) {
        return Value::from_safe_string(String::new());
    }
    let (design, reviews) = super::env::current_rt(state).and_then(|r| r.page.as_ref().map(|p| (p.design_mode, p.reviews_ready))).unwrap_or((false, false));
    Value::from_safe_string(crate::liquid::theme::app_blocks::app_block_html(&b, design, reviews))
}

/// `{% content_for 'blocks' %}` / `'block', id: …`: the Liquid tag itself, run on the page's
/// hooks with this section's variables, so theme blocks (still Liquid files) draw exactly as on
/// the Liquid path. `pairs` keeps the tag's arguments in order: `[["id", "x"], ...]`.
fn content_for(state: &State, kind: String, pairs: Value) -> Result<Value, Error> {
    let Some(page) = super::env::current_rt(state).and_then(|r| r.page.clone()) else { return Ok(Value::from_safe_string(String::new())) };
    if !kind.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(Error::new(minijinja::ErrorKind::InvalidOperation, "content_for: bad kind"));
    }
    let mut env = Obj::new();
    let mut src = format!("{{% content_for '{kind}'");
    if let Ok(items) = pairs.try_iter() {
        for (i, pair) in items.enumerate() {
            let key = pair.get_item(&Value::from(0)).ok().and_then(|k| k.as_str().map(str::to_string)).unwrap_or_default();
            if key.is_empty() || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.') {
                return Err(Error::new(minijinja::ErrorKind::InvalidOperation, "content_for: bad argument name"));
            }
            let var = format!("__koomerce_cf{i}");
            env.insert(var.as_str(), from_mj(&pair.get_item(&Value::from(1)).unwrap_or(Value::UNDEFINED)));
            src.push_str(&format!(", {key}: {var}"));
        }
    }
    src.push_str(" %}");
    if let Some(s) = state.lookup(SECTION_KEY).filter(|s| !s.is_undefined()) {
        env.insert("section", from_mj(&s));
    }
    for name in CLOSEST_RESOURCES.iter().copied().chain(["closest"]) {
        if let Some(v) = state.lookup(name).filter(|v| !v.is_undefined()) {
            env.insert(name, from_mj(&v));
        }
    }
    page.render_liquid_fragment(&src, env).map(Value::from_safe_string).map_err(|e| Error::new(minijinja::ErrorKind::InvalidOperation, format!("content_for: {e}")))
}

/// A bare `size` in a snippet rendered with no `size` argument: Liquid reads the page globals'
/// key count there (`Context::lookup_root`), so the converted call passes the same number.
fn globals_size(state: &State) -> Value {
    match super::env::current_rt(state).and_then(|r| r.page.clone()) {
        Some(p) => Value::from((p.globals.len() + p.entry.engine.hidden_globals) as i64),
        None => Value::UNDEFINED,
    }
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

/// Adds `shopify_form`, `script_nonce`, `shopify_paginate`, `html_escape`, Liquid's `split` and
/// `replace`, and a Liquid-printing `safe`.
pub fn register(env: &mut Environment<'static>) {
    env.add_function("shopify_app_block", app_block);
    env.add_function("shopify_content_for", content_for);
    env.add_function("shopify_globals_size", globals_size);
    // `money`, the most used filter on a product grid, straight to the Liquid money code: the same
    // function the bridge ends in, without building a Liquid context per price.
    env.add_filter("money", |state: &State, v: Value, _rest: minijinja::value::Rest<minijinja::value::ValueOrKwargs>| -> Result<Value, Error> {
        let rt = rt_runtime(state);
        let text = match rt.as_ref().and_then(|r| r.downcast_ref::<ThemeRuntime>()) {
            Some(theme) => crate::liquid::filters::shopify_money::money(theme, &from_mj(&v)),
            None => Err(crate::liquid::error::Error::render("Liquid render without a runtime")),
        }
        .map_err(|e| Error::new(minijinja::ErrorKind::InvalidOperation, format!("money: {e}")))?;
        Ok(Value::from_safe_string(text))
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
    // `{% with paginate = shopify_paginate(collection.products, 12) %}`: Liquid's
    // `{% paginate collection.products by 12 %}` (the `paginate` object; the list is not cut).
    env.add_function("shopify_paginate", |list: Value, size: Option<f64>| -> Value {
        to_mj(&crate::liquid::tags::paginate::paginate_object(&from_mj(&list), size.unwrap_or(12.0)))
    });
    // Liquid's `escape`: always escapes, also text already marked safe, and the result is safe
    // (later filters work on the escaped text, as in Liquid).
    // Done here, not through the bridge (a hot filter): the same bytes as Liquid's `escape`.
    env.add_filter("html_escape", |v: Value| -> Value {
        let text = match v.as_str() {
            Some(s) => s.to_string(),
            None if v.is_undefined() || v.is_none() => String::new(),
            None => stringify(&from_mj(&v)),
        };
        if !text.bytes().any(|b| matches!(b, b'&' | b'<' | b'>' | b'"' | b'\'')) {
            return Value::from_safe_string(text);
        }
        Value::from_safe_string(crate::liquid::filters::html::escape(&text))
    });
    // Liquid's `replace`: the arguments are plain text, never escaped; safe text stays safe
    // (`x | html_escape | replace("[", "<em>")` keeps the `<em>`). `count` replaces that many.
    env.add_filter("replace", |state: &State, v: Value, from: Value, to: Value, count: Option<usize>| -> Result<Value, Error> {
        let text = |x: &Value| match x.as_str() {
            Some(s) => s.to_string(),
            None => stringify(&from_mj(x)),
        };
        let out = match count {
            None => super::env::apply_liquid(state, "replace", &Value::from(text(&v)), &[from, to])?.as_str().unwrap_or("").to_string(),
            Some(n) => text(&v).replacen(&text(&from), &text(&to), n),
        };
        Ok(if v.is_safe() { Value::from_safe_string(out) } else { Value::from(out) })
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
    use minijinja::{Error, State, Value};

    /// Hot filters, new path against the old one, same binary:
    ///   cargo test --release --bin storefront-rs jinja::shopify::tests::hot_filters_bench -- --ignored --nocapture
    /// `money` (looked up once in `base()`) against the old per-call name lookups, and
    /// `html_escape` (done in place) against `escape` through the bridge. Same bytes asserted.
    #[test]
    #[ignore]
    fn hot_filters_bench() {
        let mut env = crate::jinja::env::base().clone();
        env.add_filter("old_money", |state: &State, v: Value| crate::jinja::env::apply_liquid(state, "money", &v, &[]));
        env.add_filter("old_escape", |state: &State, v: Value| -> Result<Value, Error> {
            let out = crate::jinja::env::apply_liquid(state, "escape", &v, &[])?;
            Ok(Value::from_safe_string(out.as_str().unwrap_or("").to_string()))
        });
        env.add_template("fast", "{% for p in prices %}{{ p | money }}{{ t | html_escape }}{% endfor %}").unwrap();
        env.add_template("old", "{% for p in prices %}{{ p | old_money }}{{ t | old_escape }}{% endfor %}").unwrap();
        let prices: Vec<i64> = (0..2000).map(|i| 1999 + i * 7).collect();
        let rt: std::sync::Arc<dyn std::any::Any + Send + Sync> = std::sync::Arc::new(crate::liquid::runtime::ThemeRuntime { currency: "INR".into(), ..Default::default() });
        let rt = Value::from_dyn_object(std::sync::Arc::new(crate::jinja::env::RenderRt::new(Some(rt))));
        let ctx = minijinja::context! { prices => prices, t => "A & B <b>\"Glass\" pad</b>", __koomerce_rt => rt };
        let fast = env.get_template("fast").unwrap();
        let old = env.get_template("old").unwrap();
        assert_eq!(fast.render(&ctx).unwrap(), old.render(&ctx).unwrap(), "same bytes");
        let time = |t: &minijinja::Template| {
            let mut runs: Vec<f64> = (0..60)
                .map(|_| {
                    let s = std::time::Instant::now();
                    std::hint::black_box(t.render(&ctx).unwrap());
                    s.elapsed().as_secs_f64() * 1e6 / 2000.0
                })
                .collect();
            runs.sort_by(|a, b| a.partial_cmp(b).unwrap());
            runs[30]
        };
        let (o, f) = (time(&old), time(&fast));
        println!("hot filters per item (money + escape): old {o:.3} us, new {f:.3} us, {:.2}x", o / f);
    }

    #[test]
    fn html_escape_matches_liquid_escape() {
        let mut env = crate::jinja::env::base().clone();
        env.add_filter("old_escape", |state: &State, v: Value| -> Result<Value, Error> {
            let out = crate::jinja::env::apply_liquid(state, "escape", &v, &[])?;
            Ok(Value::from_safe_string(out.as_str().unwrap_or("").to_string()))
        });
        env.add_template("t", "{% for v in vals %}[{{ v | html_escape }}|{{ v | old_escape }}]{% endfor %}{{ nope | html_escape }}|{{ nope | old_escape }}").unwrap();
        let ctx = minijinja::context! { vals => vec![Value::from("a<b>&\"'"), Value::from("plain"), Value::from(12), Value::from(1.5), Value::from(true), Value::from(()), Value::from(vec![1, 2])] };
        let out = env.get_template("t").unwrap().render(ctx).unwrap();
        for part in out.split(']').filter(|p| p.starts_with('[')) {
            let (a, b) = part[1..].split_once('|').unwrap();
            assert_eq!(a, b, "{out}");
        }
        assert!(out.ends_with('|'), "{out}");
    }

    #[test]
    fn prints_like_liquid() {
        let mut env = crate::jinja::env::base().clone();
        env.add_template("b", "{{ true | safe }}|{{ true }}|{{ 1.5 | safe }}|{{ none | safe }}|{{ \"a,b,,\" | split(\",\") | length }}|{{ \"\" | split(\",\") | length }}").unwrap();
        let out = env.get_template("b").unwrap().render(minijinja::context! {}).unwrap();
        assert_eq!(out, "true|true|1.5||2|0");
    }

    #[test]
    fn caller_names_can_be_hidden_and_loops_share_a_namespace() {
        let mut env = crate::jinja::env::base().clone();
        env.add_template("p", "[{{ v }}]{% if v is nil %}nil{% endif %}{{ v.x }}").unwrap();
        env.add_template("s", "{% set v = 1 %}{% with v=undefined %}{% include 'p' %}{% endwith %}|{% set ns = namespace() %}{% for i in [1,2] %}{% set ns.a = i %}{% endfor %}{{ ns.a }}").unwrap();
        let out = env.get_template("s").unwrap().render(minijinja::context! {}).unwrap();
        assert_eq!(out, "[]nil|2");
    }

    #[test]
    fn escape_replace_and_paginate_like_liquid() {
        let mut env = crate::jinja::env::base().clone();
        env.add_template(
            "e",
            "{{ \"<b>[x]</b>\" | html_escape | replace(\"[\", \"<em>\") | replace(\"]\", \"</em>\") }}|{{ \"a<b\" | replace(\"<\", \"-\") }}|{{ \"<i>\" | safe | html_escape }}|{% with paginate = shopify_paginate([1, 2, 3], 2) %}{{ paginate.pages }} {{ paginate.next.url }}{% endwith %}",
        )
        .unwrap();
        let out = env.get_template("e").unwrap().render(minijinja::context! {}).unwrap();
        assert_eq!(out, "&lt;b&gt;<em>x</em>&lt;/b&gt;|a-b|&lt;i&gt;|2 ?page=2");
    }

    #[test]
    fn form_and_nonce() {
        let mut env = crate::jinja::env::base().clone();
        let src = super::nonce_scripts("{% call(form) shopify_form(\"contact\", none, id=\"c\", class=\"x\") %}<i>{{ form.id }}</i>{% endcall %}<script>1</script>");
        assert!(src.contains("<script{{ script_nonce() }}>"), "{src}");
        env.add_template_owned("f", src).unwrap();
        let out = env.get_template("f").unwrap().render(minijinja::context! {}).unwrap();
        assert!(out.starts_with("<form method=\"post\" action=\"/theme-actions/contact\" accept-charset=\"UTF-8\" id=\"c\" class=\"x\"><input type=\"hidden\" name=\"form_type\" value=\"contact\" />"), "{out}");
        assert!(out.contains("<i>c</i></form><script>1</script>"), "{out}");
    }
}
