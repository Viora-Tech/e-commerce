//! The account pages' plain forms (Next's `theme-actions/address-save`, `address-delete`,
//! `address-default` in `lib/account-form-actions.ts`), asked while `STOREFRONT_RS_ACTIONS`
//! names `account`: the same checks (`AddressInputSchema`), the same writes (`createAddress`,
//! `updateAddress`, `deleteAddress`, `setDefaultAddress` in core `accounts/addresses.ts`) and the
//! same answers (a 303, or `{location, ok, errors?}` for `accept: application/json`).
//! Parity: tools/actions_parity/account.parity.test.ts on a scratch database copy.
//!
//! Next has already checked the post's origin before it asks. A value Rust cannot cut exactly
//! like JS (`String.slice` through a surrogate pair) or a multipart body it cannot read is
//! handed back (`501` + `x-rs-fallback`).
use super::checkout::gst::state_name;
use super::db::{write_tx, WTx};
use super::{cookie, fallback, form_fields, Ctx, NEW_ID};
use crate::{text, AnyErr};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use serde_json::Value;
use uuid::Uuid;

/// `MAX_FIELD`: the longest value read from a field (UTF-16 units, as `String.slice`).
const MAX_FIELD: usize = 2000;
/// `MAX_ADDRESSES`.
const MAX_ADDRESSES: i64 = 20;

/// zod 4's string length (`codePointLength`): code points, not UTF-16 units (zod 4.6).
fn zod_len(s: &str) -> usize {
    s.chars().count()
}

/// `v.slice(0, MAX_FIELD)`; Err when the cut would split a surrogate pair (JS keeps half).
fn js_cut(s: &str) -> Result<&str, ()> {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        let n = c.len_utf16();
        if units + n > MAX_FIELD {
            return if units == MAX_FIELD { Ok(&s[..i]) } else { Err(()) };
        }
        units += n;
    }
    Ok(s)
}

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    super::zodish::js_trim(s)
}

/// The post's fields, `formData().get(name)` (the first value), cut as `field()` cuts.
struct Form(Vec<(String, String)>);

impl Form {
    fn get(&self, name: &str) -> Result<&str, ()> {
        match self.0.iter().find(|(k, _)| k == name) {
            Some((_, v)) => js_cut(v),
            None => Ok(""),
        }
    }
}

/// `UUID` in account-form-actions.ts (any case).
fn uuid_shaped(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// `normaliseMobile`.
fn normalise_mobile(raw: &str) -> Option<String> {
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    let local = if digits.len() == 12 && digits.starts_with("91") { &digits[2..] } else { &digits[..] };
    let t = if local.len() == 11 && local.starts_with('0') { &local[1..] } else { local };
    let b = t.as_bytes();
    (b.len() == 10 && (b'6'..=b'9').contains(&b[0])).then(|| t.to_string())
}

/// `PINCODE_PATTERN`.
fn pincode_ok(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 6 && (b'1'..=b'9').contains(&b[0]) && b.iter().all(u8::is_ascii_digit)
}

/// An address `AddressInputSchema` accepted (label, billing and GST left out: kept on an edit).
#[derive(Debug, Clone, PartialEq)]
pub struct Parsed {
    pub name: String,
    pub line1: String,
    pub line2: Option<String>,
    pub city: String,
    pub state_code: String,
    pub pincode: String,
    pub phone: String,
    pub is_default: bool,
}

/// Field errors in the order zod reports them (a JS object keeps insertion order).
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Errors(pub Vec<(String, String)>);

impl Errors {
    fn insert(&mut self, k: String, v: String) {
        if !self.0.iter().any(|(x, _)| *x == k) {
            self.0.push((k, v));
        }
    }
    fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
    /// `JSON.stringify(errors)`.
    pub fn json(&self) -> String {
        let body: Vec<String> = self.0.iter().map(|(k, v)| format!("{}:{}", Value::from(k.as_str()), Value::from(v.as_str()))).collect();
        format!("{{{}}}", body.join(","))
    }
}

/// `text(max)`: trim, then `Required` / `Too long`.
fn text_field(errors: &mut Errors, key: &str, raw: &str, max: usize) -> String {
    let v = js_trim(raw);
    let n = zod_len(v);
    if n < 1 {
        errors.insert(key.into(), "Required".into());
    } else if n > max {
        errors.insert(key.into(), "Too long".into());
    }
    v.to_string()
}

/// `AddressInputSchema.safeParse` + `fieldErrors` for the form's strings (keys in the schema's
/// order, the first message per field).
pub fn parse_address(f: &AddressFields) -> Result<Parsed, Errors> {
    let mut e = Errors::default();
    let name = text_field(&mut e, "name", &f.name, 120);
    let line1 = text_field(&mut e, "line1", &f.line1, 200);
    let l2 = js_trim(&f.line2);
    if zod_len(l2) > 200 {
        e.insert("line2".into(), "Too big: expected string to have <=200 characters".into());
    }
    let line2 = (!l2.is_empty()).then(|| l2.to_string());
    let city = text_field(&mut e, "city", &f.city, 80);
    let state_code = js_trim(&f.state_code).to_uppercase();
    if state_name(Some(&state_code)).is_none() {
        e.insert("stateCode".into(), "Unknown state".into());
    }
    let pincode = js_trim(&f.pincode).to_string();
    if !pincode_ok(&pincode) {
        e.insert("pincode".into(), "Enter a six digit PIN code".into());
    }
    let phone = normalise_mobile(&f.phone);
    if phone.is_none() {
        e.insert("phone".into(), "Enter a ten digit mobile number".into());
    }
    if !e.is_empty() {
        return Err(e);
    }
    Ok(Parsed { name, line1, line2, city, state_code, pincode, phone: phone.unwrap_or_default(), is_default: f.is_default })
}

/// The address form's values, as `addressInput` reads them.
pub struct AddressFields {
    pub name: String,
    pub phone: String,
    pub line1: String,
    pub line2: String,
    pub city: String,
    pub state_code: String,
    pub pincode: String,
    pub is_default: bool,
}

fn address_fields(form: &Form, id: &str) -> Result<AddressFields, ()> {
    let p = format!("address-{}", if id.is_empty() { "new" } else { id });
    let g = |k: &str| form.get(&format!("{p}-{k}")).map(str::to_string);
    Ok(AddressFields {
        name: g("name")?,
        phone: g("phone")?,
        line1: g("line1")?,
        line2: g("line2")?,
        city: g("city")?,
        state_code: g("state")?,
        pincode: g("pincode")?,
        is_default: form.get("isDefault")? == "true",
    })
}

/// `go()`: a 303 for a plain form, `{location, ...extra}` for a script (`extra` is the rest of
/// the object's text, already in JS key order).
fn go(ctx: &Ctx, location: &str, extra: &str) -> Response {
    let wants_json = ctx.headers.get(header::ACCEPT).and_then(|v| v.to_str().ok()).is_some_and(|a| a.contains("application/json"));
    if wants_json {
        return text(StatusCode::OK, "application/json", format!("{{\"location\":{},{extra}}}", Value::from(location)));
    }
    let mut r = text(StatusCode::SEE_OTHER, "text/plain", String::new());
    r.headers_mut().remove(header::CONTENT_TYPE);
    r.headers_mut().insert(header::LOCATION, HeaderValue::from_str(location).unwrap_or(HeaderValue::from_static("/account/addresses")));
    r
}

/// `POST account/address-save` | `address-delete` | `address-default`.
pub(super) async fn address(ctx: &Ctx, action: &str, body: &[u8]) -> Result<Response, AnyErr> {
    let ctype = ctx.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    // `req.formData()` reads only these two; anything else reads as an empty form there.
    let kind = ctype.trim_start().to_ascii_lowercase();
    if !kind.starts_with("application/x-www-form-urlencoded") && !kind.starts_with("multipart/form-data") {
        return Ok(fallback("account:body"));
    }
    let Some(fields) = form_fields(ctype, body) else { return Ok(fallback("account:multipart")) };
    let form = Form(fields);
    let Ok(id) = form.get("id").map(str::to_string) else { return Ok(fallback("account:surrogate")) };
    let choose = || text(StatusCode::UNPROCESSABLE_ENTITY, "text/plain;charset=UTF-8", "Choose an address".into());
    if !id.is_empty() && !uuid_shaped(&id) {
        return Ok(choose());
    }
    if id.is_empty() && action != "address-save" {
        return Ok(choose());
    }
    let input = if action == "address-save" {
        match address_fields(&form, &id) {
            Ok(f) => Some(f),
            Err(()) => return Ok(fallback("account:surrogate")),
        }
    } else {
        None
    };
    let token = cookie(&ctx.headers, "wc_customer").map(str::to_string);
    let c = ctx.st.pool.get().await?;
    let secret = ctx.st.secret.clone();
    let store = ctx.store;
    let address_id = (!id.is_empty()).then(|| Uuid::parse_str(&id)).transpose()?;
    // As the Next route: the session's shopper first (a separate read there), then the write.
    let me: Option<Uuid> = write_tx!(&c, store, ctx.catalog, |tx| async {
        super::checkout::store_credit::session_customer(tx, token.as_deref(), &secret).await
    })?;
    let Some(me) = me else { return Ok(go(ctx, "/account/login", "\"ok\":false")) };
    let outcome: Result<(), Errors> = write_tx!(&c, store, ctx.catalog, |tx| async {
        match (action, input.as_ref()) {
            ("address-save", Some(f)) => save(tx, me, address_id, f).await,
            ("address-delete", _) => delete_address(tx, me, address_id.unwrap_or_default()).await.map(|_| Ok(())),
            _ => set_default(tx, me, address_id.unwrap_or_default()).await.map(|_| Ok(())),
        }
    })?;
    Ok(match outcome {
        Ok(()) => go(ctx, "/account/addresses", "\"ok\":true"),
        Err(errors) => {
            let back = format!("/account/addresses?edit={}", if id.is_empty() { "new" } else { &id });
            go(ctx, &back, &format!("\"ok\":false,\"errors\":{}", errors.json()))
        }
    })
}

fn form_error(msg: &str) -> Errors {
    Errors(vec![("form".into(), msg.into())])
}

/// `createAddress` / `updateAddress`.
async fn save(tx: &WTx<'_>, me: Uuid, id: Option<Uuid>, f: &AddressFields) -> Result<Result<(), Errors>, AnyErr> {
    let a = match parse_address(f) {
        Ok(a) => a,
        Err(e) => return Ok(Err(e)),
    };
    match id {
        None => {
            let count: i64 = tx.query("select count(*) from customer_address where customer_id = $1", &[&me]).await?[0].get(0);
            if count >= MAX_ADDRESSES {
                return Ok(Err(form_error("Address book is full")));
            }
            let is_default = count == 0 || a.is_default;
            if is_default {
                clear_default(tx, me, None).await?;
            }
            let sql = format!(
                "insert into customer_address (id, store_id, customer_id, name, line1, line2, city, state_code, pincode, phone, is_default, is_default_billing) \
                 values ({NEW_ID}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false)"
            );
            tx.execute(&sql, &[&tx.store, &me, &a.name, &a.line1, &a.line2, &a.city, &a.state_code, &a.pincode, &a.phone, &is_default]).await?;
            if is_default {
                sync_default_snapshot(tx, me).await?;
            }
        }
        Some(id) => {
            let rows = tx
                .query("select is_default, is_default_billing from customer_address where id = $1 and customer_id = $2", &[&id, &me])
                .await?;
            let Some(r) = rows.first() else { return Ok(Err(form_error("Address not found"))) };
            let is_default = r.get::<_, bool>(0) || a.is_default;
            let is_default_billing: bool = r.get(1);
            if is_default {
                clear_default(tx, me, Some(id)).await?;
            }
            if is_default_billing {
                tx.execute(
                    "update customer_address set is_default_billing = false where customer_id = $1 and is_default_billing = true and id <> $2",
                    &[&me, &id],
                )
                .await?;
            }
            tx.execute(
                "update customer_address set name = $3, line1 = $4, line2 = $5, city = $6, state_code = $7, pincode = $8, phone = $9, \
                 is_default = $10, is_default_billing = $11, updated_at = date_trunc('milliseconds', clock_timestamp()) \
                 where id = $1 and customer_id = $2",
                &[&id, &me, &a.name, &a.line1, &a.line2, &a.city, &a.state_code, &a.pincode, &a.phone, &is_default, &is_default_billing],
            )
            .await?;
            if is_default {
                sync_default_snapshot(tx, me).await?;
            }
        }
    }
    Ok(Ok(()))
}

/// `clearDefault`.
async fn clear_default(tx: &WTx<'_>, me: Uuid, except: Option<Uuid>) -> Result<(), AnyErr> {
    match except {
        Some(id) => tx.execute("update customer_address set is_default = false where customer_id = $1 and is_default = true and id <> $2", &[&me, &id]).await?,
        None => tx.execute("update customer_address set is_default = false where customer_id = $1 and is_default = true", &[&me]).await?,
    };
    Ok(())
}

/// `syncDefaultSnapshot`: `customer.default_address` follows the default row.
async fn sync_default_snapshot(tx: &WTx<'_>, me: Uuid) -> Result<(), AnyErr> {
    tx.execute(
        "update customer c set default_address = jsonb_build_object('name', a.name, 'line1', a.line1, 'line2', a.line2, 'city', a.city, \
         'stateCode', a.state_code, 'pincode', a.pincode, 'country', 'IN', 'phone', a.phone), \
         updated_at = date_trunc('milliseconds', clock_timestamp()) \
         from (select * from customer_address where customer_id = $1 and is_default = true limit 1) a where c.id = $1",
        &[&me],
    )
    .await?;
    Ok(())
}

/// `setDefaultAddress` (false: not the shopper's).
async fn set_default(tx: &WTx<'_>, me: Uuid, id: Uuid) -> Result<bool, AnyErr> {
    let owned = tx.query("select id from customer_address where id = $1 and customer_id = $2", &[&id, &me]).await?;
    if owned.is_empty() {
        return Ok(false);
    }
    clear_default(tx, me, Some(id)).await?;
    tx.execute(
        "update customer_address set is_default = true, updated_at = date_trunc('milliseconds', clock_timestamp()) where id = $1 and customer_id = $2",
        &[&id, &me],
    )
    .await?;
    sync_default_snapshot(tx, me).await?;
    Ok(true)
}

/// `deleteAddress`: a deleted default passes to the next in `listAddresses` order.
async fn delete_address(tx: &WTx<'_>, me: Uuid, id: Uuid) -> Result<bool, AnyErr> {
    let gone = tx.query("delete from customer_address where id = $1 and customer_id = $2 returning is_default", &[&id, &me]).await?;
    let Some(g) = gone.first() else { return Ok(false) };
    if g.get::<_, bool>(0) {
        let next = tx
            .query(
                "select id from customer_address where customer_id = $1 order by is_default desc, created_at desc, id asc limit 1",
                &[&me],
            )
            .await?;
        match next.first() {
            Some(n) => {
                set_default(tx, me, n.get(0)).await?;
            }
            None => {
                tx.execute(
                    "update customer set default_address = null, updated_at = date_trunc('milliseconds', clock_timestamp()) where id = $1",
                    &[&me],
                )
                .await?;
            }
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fields(name: &str, phone: &str, state: &str, pin: &str) -> AddressFields {
        AddressFields {
            name: name.into(),
            phone: phone.into(),
            line1: "14 MG Road".into(),
            line2: "  ".into(),
            city: "Bengaluru".into(),
            state_code: state.into(),
            pincode: pin.into(),
            is_default: false,
        }
    }

    #[test]
    fn checks_like_the_schema() {
        let e = parse_address(&AddressFields { line1: String::new(), line2: "x".repeat(201), city: String::new(), ..fields("", "", "ka ", "0123") }).unwrap_err();
        assert_eq!(
            e.json(),
            r#"{"name":"Required","line1":"Required","line2":"Too big: expected string to have <=200 characters","city":"Required","pincode":"Enter a six digit PIN code","phone":"Enter a ten digit mobile number"}"#
        );
        // zod counts code points: 60 emoji fit in 120, 61 do not.
        assert!(parse_address(&fields(&"😀".repeat(120), "9876543210", "KA", "560001")).is_ok());
        assert_eq!(parse_address(&fields(&"😀".repeat(121), "9876543210", "KA", "560001")).unwrap_err().json(), r#"{"name":"Too long"}"#);
        let e = parse_address(&fields(&"a".repeat(121), "+91 98765 43210", "zz", "560001")).unwrap_err();
        assert_eq!(e.json(), r#"{"name":"Too long","stateCode":"Unknown state"}"#);
        let ok = parse_address(&fields(" Asha ", "098765 43210", " ka", " 560001 ")).unwrap();
        assert_eq!((ok.name.as_str(), ok.state_code.as_str(), ok.pincode.as_str(), ok.phone.as_str(), ok.line2), ("Asha", "KA", "560001", "9876543210", None));
    }

    #[test]
    fn cuts_like_slice() {
        let s = "a".repeat(1999) + "😀";
        assert!(js_cut(&s).is_err());
        let s = "a".repeat(2000) + "😀";
        assert_eq!(js_cut(&s).unwrap().len(), 2000);
        assert!(uuid_shaped("01A2A000-0000-7000-8000-000000000001"));
        assert!(!uuid_shaped("{01a2a000-0000-7000-8000-000000000001}"));
    }
}
