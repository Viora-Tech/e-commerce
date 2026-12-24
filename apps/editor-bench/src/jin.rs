//! The MiniJinja side: our one-file sections (`themes/jinja/sections/*.section`).
//!
//! - Settings are top-level variables (`heading`, not `section.settings.heading`); blocks are
//!   `blocks`, each with its settings next to `id` and `type` (`link.label`).
//! - Autoescape is on for every template, so templates never write `| escape`. The escaping
//!   writes the same characters as Liquid's `escape` (`&#34;`, `&#39;`), not MiniJinja's default
//!   (which also turns `/` into `&#x2f;`), so both versions give the same bytes.
//! - `trim_blocks` + `lstrip_blocks`: a line holding only `{% ... %}` leaves nothing behind, so
//!   templates need no `{%-` dashes.
//! - Images (`image` settings, product and collection pictures) are objects: `image.size(600)`
//!   gives the sized URL, `image.alt`, `{% if image %}`.
//! - `money`, `t(...)`, `url_encode` and `lines_to_br` call the very same Rust functions as the
//!   Liquid filters, so the two can only differ in template work, not in filter work.

use crate::liquid::filters::html::{escape as liquid_escape, replace_newlines};
use crate::liquid::filters::shopify_assets::translate;
use crate::liquid::filters::shopify_media::image_url;
use crate::liquid::filters::shopify_money::money;
use crate::liquid::filters::url::encode_uri_component;
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::value::{stringify, Obj as LObj, Value as LValue};
use crate::theme::{wrap, Theme};
use minijinja::syntax::SyntaxConfig;
use minijinja::value::{Object, Serde, Value};
use minijinja::{AutoEscape, Environment, Error, ErrorKind, State};
use serde::Deserialize;
use serde_json::Value as Json;
use std::collections::{HashMap, HashSet};
use std::fmt::{self, Write};
use std::sync::Arc;

/// A picture: prints as its URL, `size(w)` gives the URL for width `w`.
#[derive(Debug)]
pub struct Image {
    src: String,
    alt: String,
}

impl Object for Image {
    fn get_value(self: &Arc<Self>, key: &Value) -> Option<Value> {
        match key.as_str()? {
            "src" => Some(Value::from(self.src.clone())),
            "alt" => Some(Value::from(self.alt.clone())),
            _ => None,
        }
    }
    fn is_true(self: &Arc<Self>) -> bool {
        !self.src.is_empty()
    }
    fn call_method(self: &Arc<Self>, _: &mut State<'_, '_>, method: &str, args: &[Value]) -> Result<Value, Error> {
        match method {
            "size" => {
                let w = args.first().and_then(|v| f64::try_from(v.clone()).ok()).unwrap_or(0.0);
                let mut named = LObj::new();
                named.insert("width", LValue::Num(w));
                Ok(Value::from(stringify(&image_url(&LValue::str(&self.src), &named))))
            }
            _ => Err(Error::from(ErrorKind::UnknownMethod)),
        }
    }
    fn render(self: &Arc<Self>, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.src)
    }
}

/// A JSON value as a MiniJinja value.
fn sj(v: &Json) -> Value {
    Value::from(Serde(v))
}

fn image_of(j: &Json) -> Value {
    match j {
        Json::String(s) => Value::from_object(Image { src: s.clone(), alt: String::new() }),
        Json::Object(o) => Value::from_object(Image {
            src: o.get("src").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            alt: o.get("alt").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        }),
        _ => Value::from(()),
    }
}

/// A JSON record with its `image` field turned into an `Image`.
fn with_image(j: &Json) -> Value {
    let Some(o) = j.as_object() else { return sj(j) };
    Value::from_pairs(o.iter().map(|(k, v)| (k.clone(), if k == "image" { image_of(v) } else { sj(v) })))
}

/// Writes `s` escaped exactly like Liquid's `escape`.
fn write_escaped(out: &mut impl Write, s: &str) -> fmt::Result {
    let mut last = 0;
    for (i, b) in s.bytes().enumerate() {
        let rep = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&#34;",
            b'\'' => "&#39;",
            _ => continue,
        };
        out.write_str(&s[last..i])?;
        out.write_str(rep)?;
        last = i + 1;
    }
    out.write_str(&s[last..])
}

pub struct JinjaSide {
    pub env: Environment<'static>,
    /// Per section type, the settings that are images.
    images: HashMap<String, HashSet<String>>,
}

impl JinjaSide {
    /// Environment configured, helpers and globals added; no template compiled.
    pub fn setup(theme: &Theme) -> Self {
        let mut env = Environment::new();
        env.set_syntax(SyntaxConfig::builder().trim_blocks(true).lstrip_blocks(true).keep_trailing_newline(true).build().expect("syntax"));
        env.set_auto_escape_callback(|_| AutoEscape::Html);
        env.set_formatter(|out, state, v| {
            if v.is_undefined() || v.is_none() {
                return Ok(());
            }
            if v.is_safe() || matches!(state.auto_escape(), AutoEscape::None) {
                return write!(out, "{v}").map_err(Error::from);
            }
            match v.as_str() {
                Some(s) => write_escaped(out, s),
                None => write_escaped(out, &v.to_string()),
            }
            .map_err(Error::from)
        });
        let locale = Arc::new(LValue::deserialize(&theme.locale).unwrap_or(LValue::Undefined));
        let rt = Arc::new(ThemeRuntime { currency: "INR".into(), ..Default::default() });
        env.add_function("t", move |key: &str| translate(&locale, key, &[]));
        env.add_filter("money", move |v: Value| -> Result<String, Error> {
            let n = f64::try_from(v).unwrap_or(f64::NAN);
            money(&rt, &LValue::Num(n)).map_err(|e| Error::new(ErrorKind::InvalidOperation, e.to_string()))
        });
        env.add_filter("url_encode", |s: &str| encode_uri_component(s).replace("%20", "+"));
        env.add_filter("lines_to_br", |s: &str| Value::from_safe_string(replace_newlines(&liquid_escape(s), "<br />\n")));
        env.add_global("shop", sj(&theme.data["store"]));
        let list = |k: &str| Value::from_iter(theme.data[k].as_array().into_iter().flatten().map(with_image));
        env.add_global("products", list("products"));
        env.add_global("collections", list("collections"));
        let images = theme
            .jinja
            .sections
            .iter()
            .map(|s| (s.kind.clone(), s.schema.settings.iter().filter(|x| x.kind == "image").map(|x| x.id.clone()).collect()))
            .collect();
        JinjaSide { env, images }
    }

    /// Setup plus every section and snippet compiled.
    pub fn new(theme: &Theme) -> Result<Self, String> {
        let mut side = Self::setup(theme);
        for (name, src) in &theme.jinja.snippets {
            side.env.add_template_owned(name.clone(), src.clone()).map_err(|e| format!("jinja parse {name}: {e}"))?;
        }
        for s in &theme.jinja.sections {
            side.env.add_template_owned(s.kind.clone(), s.body.clone()).map_err(|e| format!("jinja parse {}: {e}", s.kind))?;
        }
        Ok(side)
    }

    /// The section's variables: its settings at the top level, plus `blocks`.
    fn context(&self, inst: &Json, kind: &str) -> Value {
        let images = self.images.get(kind);
        let settings = inst["settings"].as_object();
        let blocks = Value::from_iter(inst["blocks"].as_array().into_iter().flatten().map(|b| {
            let head = [("id".to_string(), sj(&b["id"])), ("type".to_string(), sj(&b["type"]))];
            let fields = b["settings"].as_object().into_iter().flatten().map(|(k, v)| (k.clone(), sj(v)));
            Value::from_pairs(head.into_iter().chain(fields))
        }));
        let vars = settings.into_iter().flatten().map(|(k, v)| {
            let val = if images.is_some_and(|i| i.contains(k)) { image_of(v) } else { sj(v) };
            (k.clone(), val)
        });
        Value::from_pairs(vars.chain(std::iter::once(("blocks".to_string(), blocks))))
    }

    pub fn render_section(&self, inst: &Json) -> Result<String, String> {
        let kind = inst["type"].as_str().unwrap_or("");
        let tpl = self.env.get_template(kind).map_err(|e| format!("jinja: {e}"))?;
        let html = tpl.render(self.context(inst, kind)).map_err(|e| format!("jinja render {kind}: {e:#}"))?;
        Ok(wrap(inst["id"].as_str().unwrap_or(""), &html))
    }

    pub fn render_page(&self, page: &Json) -> Result<String, String> {
        let parts: Result<Vec<String>, String> = crate::theme::visible(page).map(|s| self.render_section(s)).collect();
        Ok(parts?.join("\n"))
    }
}
