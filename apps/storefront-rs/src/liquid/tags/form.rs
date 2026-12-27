//! `{% form 'product', product %}`: the theme's form, posting to our handlers instead of Shopify's
//! endpoints, with the hidden inputs and the inner `form` object (`form.id`, `form.errors`,
//! `form.posted_successfully?`). Port of `FormTag` in
//! `packages/core/src/theme-import/engine.ts` (`readFormArgs`, `FORM_ACTION`, `FORM_OWN`).

use super::shopify::escape_attr;
use super::Hash;
use crate::liquid::context::Context;
use crate::liquid::engine::{render_to_string, Emitter, Engine, Node, Parser, Stop, TagNode, TokenStream};
use crate::liquid::error::{Error, Result};
use crate::liquid::expr::Expr;
use crate::liquid::lexer::{TagToken, Tokenizer};
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::value::*;

/// Where the forms a theme draws post to (`THEME_ACTIONS`).
pub const CART_ADD: &str = "/theme-actions/cart-add";
pub const NEWSLETTER: &str = "/theme-actions/newsletter";
pub const CONTACT: &str = "/theme-actions/contact";
pub const LOCALIZATION: &str = "/theme-actions/localization";

/// What a contact form shows when the Forms app is not installed for the store.
pub const FORM_UNAVAILABLE: &str =
    "<p class=\"form-unavailable\" role=\"status\">This form is not available right now.</p>";

/// `FORM_ACTION`: (action, method). Unknown types post nowhere (`#`, get).
fn form_action(kind: &str) -> (&'static str, &'static str) {
    match kind {
        "product" => (CART_ADD, "post"),
        "customer" => (NEWSLETTER, "post"),
        "contact" => (CONTACT, "post"),
        "localization" | "currency" => (LOCALIZATION, "post"),
        "cart" => ("/cart", "post"),
        "customer_login"
        | "create_customer"
        | "guest_login"
        | "recover_customer_password"
        | "reset_customer_password"
        | "activate_customer_password" => ("/account/login", "get"),
        "customer_address" => ("/account/addresses", "get"),
        "storefront_password" => ("/", "get"),
        "new_comment" => ("#", "get"),
        _ => ("#", "get"),
    }
}

/// `stringifyLiquid` (`str` in filter-values.ts): nil is '', a drop prints its `valueOf()`,
/// anything else is JavaScript's `String(v)`.
pub fn str_liquid(v: &Value) -> String {
    match v {
        Value::Undefined | Value::Null => String::new(),
        Value::Lit(_) => stringify(v),
        Value::Drop(d) => match d.value_of() {
            Some(inner) if inner.is_nil() => String::new(),
            Some(inner) => js_string(&inner),
            None => js_string(v),
        },
        _ => js_string(v),
    }
}

/// `escapeAttr(value)`: `String(value ?? '')`, then `&"<>` escaped.
pub fn escape_attr_value(v: &Value) -> String {
    let s = match v {
        Value::Undefined | Value::Null => String::new(),
        other => js_string(other),
    };
    escape_attr(&s)
}

struct FormArgs {
    kind: Option<Expr>,
    object: Option<Expr>,
    hash: Hash,
}

/// `readFormArgs`: `'type', object, key: value...`.
fn read_form_args(tk: &mut Tokenizer) -> Result<FormArgs> {
    let kind = tk.read_value()?;
    tk.skip_blank();
    if tk.peek(0) == Some(',') {
        tk.advance();
    }
    tk.skip_blank();
    let save = tk.p;
    let ident = tk.read_identifier();
    tk.skip_blank();
    let mut object = None;
    if !(!ident.is_empty() && tk.peek(0) == Some(':')) {
        tk.p = save;
        object = tk.read_value()?;
    } else {
        tk.p = save;
    }
    Ok(FormArgs { kind, object, hash: Hash::read(tk)? })
}

struct Form {
    args: FormArgs,
    body: Vec<Node>,
}

/// JavaScript `'id' in object` for the product form's hidden `product-id`.
fn object_id(v: &Value) -> Option<Value> {
    match v {
        Value::Object(o) => o.get("id").cloned(),
        Value::Drop(d) => {
            let id = d.get("id");
            if matches!(id, Value::Undefined) && !d.keys().iter().any(|k| &**k == "id") {
                None
            } else {
                Some(id)
            }
        }
        _ => None,
    }
}

impl TagNode for Form {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let kind = match &self.args.kind {
            Some(e) => str_liquid(&e.eval(ctx)?),
            None => String::new(),
        };
        let object = match &self.args.object {
            Some(e) => e.eval(ctx)?,
            None => Value::Null,
        };
        let hash = self.args.hash.render(ctx)?;
        let (action, method) = form_action(&kind);
        let (posted_form, forms_available) = match ctx.runtime::<ThemeRuntime>() {
            Some(rt) => (rt.posted_form.clone(), rt.forms_available),
            None => (None, None),
        };
        if kind == "contact" && forms_available == Some(false) {
            return out.write(FORM_UNAVAILABLE);
        }
        let mut attrs = Obj::new();
        attrs.insert("method", Value::from(method));
        attrs.insert("action", Value::from(action));
        attrs.insert("accept-charset", Value::from("UTF-8"));
        for (k, v) in hash.iter() {
            if &**k == "return_to" || matches!(v, Value::Undefined | Value::Null | Value::Bool(false)) {
                continue;
            }
            attrs.insert(k.clone(), v.clone());
        }
        if kind == "product" {
            attrs.insert("enctype", Value::from("multipart/form-data"));
        }
        let posted = posted_form.as_deref() == Some(kind.as_str());
        // A post we rejected comes back as `?form_posted=<type>_error`: the form shows its errors.
        let failed = posted_form.as_deref() == Some(format!("{kind}_error").as_str());
        let mut form = Obj::new();
        form.insert(
            "id",
            match hash.get("id") {
                Some(v) if !v.is_nil() => v.clone(),
                _ => Value::from(format!("{kind}_form")),
            },
        );
        form.insert("errors", if failed { Value::from(vec![Value::from("form")]) } else { Value::Null });
        form.insert("email", Value::from(""));
        form.insert("body", Value::from(""));
        form.insert("name", Value::from(""));
        form.insert("posted_successfully?", Value::Bool(posted));
        form.insert("posted_successfully", Value::Bool(posted));
        form.insert("set_as_default_checkbox", Value::from(""));
        let mut hidden = format!(
            "<input type=\"hidden\" name=\"form_type\" value=\"{}\" /><input type=\"hidden\" name=\"utf8\" value=\"✓\" />",
            escape_attr(&kind)
        );
        if kind == "product" {
            if let Some(id) = object_id(&object) {
                hidden.push_str(&format!(
                    "<input type=\"hidden\" name=\"product-id\" value=\"{}\" />",
                    escape_attr_value(&id)
                ));
            }
        }
        if let Some(Value::Str(to)) = hash.get("return_to") {
            hidden.push_str(&format!("<input type=\"hidden\" name=\"return_to\" value=\"{}\" />", escape_attr(to)));
        }
        // Spam trap for the contact form: a field a person never sees, so only a script fills it.
        if kind == "contact" {
            hidden.push_str("<div hidden aria-hidden=\"true\"><input type=\"text\" name=\"contact_website\" tabindex=\"-1\" autocomplete=\"off\" value=\"\" /></div>");
        }
        let mut scope = Obj::new();
        scope.insert("form", Value::from(form));
        ctx.push(scope);
        let inner = render_to_string(&self.body, ctx);
        ctx.pop();
        let inner = inner?;
        let attr_text = attrs
            .iter()
            .map(|(k, v)| match v {
                Value::Bool(true) => k.to_string(),
                _ => format!("{k}=\"{}\"", escape_attr(&str_liquid(v))),
            })
            .collect::<Vec<_>>()
            .join(" ");
        out.write(&format!("<form {attr_text}>{hidden}{inner}</form>"))
    }
}

fn parse_form(t: &TagToken, rest: &mut TokenStream, p: &Parser) -> Result<Box<dyn TagNode>> {
    let mut tk = t.tokenizer();
    let args = read_form_args(&mut tk)?;
    let (body, stop) = p.parse_until(rest, &["endform"])?;
    if let Stop::End = stop {
        return Err(Error::parse(format!("tag {} not closed", t.text())));
    }
    Ok(Box::new(Form { args, body }))
}

pub fn register(e: &mut Engine) {
    e.register_tag("form", parse_form);
}
