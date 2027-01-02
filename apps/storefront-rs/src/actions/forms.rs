//! A post from a form the merchant built (Forms app): Next's `POST /forms/<slug>/submit`
//! (`app/-o/[storeId]/[slug]/submit/route.ts` → `submitCustomForm` in `lib/custom-form-view.ts`,
//! with `checkSubmission` / `saveSubmission` / `publicFormBySlug` from
//! `packages/plugin-forms/src/custom-forms.ts` and the rules in `custom-form-types.ts`).
//! Served at `POST /rs/actions/forms/<slug>/submit` while `STOREFRONT_RS_ACTIONS` names `forms`.
//!
//! Same answers as Next: `{ ok: true }` 200, `{ ok: false, error: "limited" }` 429 (5 posts per
//! 10 minutes per IP and store, the same Redis sorted set `ratelimit:custom-form:ip:<store>:<ip>`),
//! `{ ok: false, error: "closed" }` 422 (no Forms app, no such form, a draft or a closed form),
//! `{ ok: false, error: "invalid", fields }` 422 (each field's error code, in JS key order). The
//! honeypot `company_website_url` answers "sent" and keeps nothing. A kept post writes the
//! `custom_form_submission` row and the `forms.submission_received` outbox event in one
//! transaction; Next nudges the outbox relay after Rust's 200 (`lib/storefront-rs/forms.ts`).
//!
//! Hands back (`501` + `x-rs-fallback`) before anything is counted or written when it is not
//! sure: any uploaded file (private storage is not in Rust), a body over 1 MiB or one that is not
//! a plain browser multipart post, a field list not shaped like `cleanFields` writes it, a key
//! JavaScript objects treat specially, a cut inside a surrogate pair, a web address with
//! non-ASCII text, an ink length within a hair of the minimum, or Redis failing.

use super::db::write_tx;
use super::{fallback, Ctx};
use crate::actions::checkout::delivery_db::apps_settings;
use crate::actions::zodish::js_trim;
use crate::feeds::ratelimit;
use crate::AnyErr;
use axum::http::{header, StatusCode};
use axum::response::Response;
use indexmap::IndexMap;
use regex::Regex;
use serde_json::{json, Value};
use std::sync::OnceLock;

/// The most Rust reads of one post; anything bigger (files) is Next's.
pub const MAX_BODY: usize = 1024 * 1024;
const FORMS_ID: &str = "forms";
const HONEYPOT: &str = "company_website_url";
const RULE_LIMIT: i64 = 5;
const RULE_WINDOW_MS: i64 = 10 * 60_000;
const AGREED: &str = "yes";
const TEXT_MAX: usize = 500;
const TEXTAREA_MAX: usize = 5000;
const SIGNER_NAME_MAX: usize = 120;
const SIGNATURE_CHARS: usize = 64_000;
const SIGNATURE_WIDTH: f64 = 600.0;
const SIGNATURE_HEIGHT: f64 = 200.0;
const STROKES_MAX: usize = 60;
const STROKE_POINTS_MAX: usize = 500;
const POINTS_MAX: usize = 4_000;
const INK_MIN: f64 = 80.0;
const FIELD_TYPES: [&str; 9] = ["text", "textarea", "email", "phone", "select", "url", "file", "agreement", "signature"];

/// Names an `Object.prototype` already has: `values[key]` would read them, not `undefined`.
const PROTO_KEYS: [&str; 12] = [
    "__proto__",
    "constructor",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "toString",
    "valueOf",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
];

/// Why Rust leaves the post to Next.
#[derive(Debug, PartialEq)]
pub struct Unsure(pub &'static str);

// ---------- JavaScript string rules ----------

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `s.slice(0, max)` in UTF-16 units; Unsure when the cut splits a surrogate pair.
pub(crate) fn js_slice(s: &str, max: usize) -> Result<&str, Unsure> {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        let w = c.len_utf16();
        if units + w > max {
            if units < max {
                return Err(Unsure("forms:surrogate"));
            }
            return Ok(&s[..i]);
        }
        units += w;
    }
    Ok(s)
}

/// JS `\s` (WhiteSpace + LineTerminator) as a regex class body.
const JS_SPACE: &str = r"\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}";

pub(crate) fn email_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        let c = format!("[^{JS_SPACE}@]+");
        Regex::new(&format!("^{c}@{c}\\.{c}$")).unwrap()
    })
}

fn phone_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(&format!("^[+()0-9{JS_SPACE}-]{{6,20}}$")).unwrap())
}

fn blank_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"\{([A-Za-z0-9_]{1,50})\}").unwrap())
}

/// The JSON text of an object with these keys in JavaScript's own order: array-index keys
/// first (ascending), then the rest as inserted.
pub(crate) fn js_object(map: &IndexMap<String, String>) -> String {
    let index = |k: &str| -> Option<u64> {
        let canonical = k == "0" || (!k.is_empty() && !k.starts_with('0') && k.bytes().all(|b| b.is_ascii_digit()));
        if !canonical || k.len() > 10 {
            return None;
        }
        k.parse::<u64>().ok().filter(|n| *n < 4_294_967_295)
    };
    let mut nums: Vec<(u64, &String, &String)> = map.iter().filter_map(|(k, v)| index(k).map(|n| (n, k, v))).collect();
    nums.sort_by_key(|x| x.0);
    let rest = map.iter().filter(|(k, _)| index(k).is_none());
    let parts: Vec<String> = nums
        .into_iter()
        .map(|(_, k, v)| (k, v))
        .chain(rest)
        .map(|(k, v)| format!("{}:{}", Value::from(k.as_str()), Value::from(v.as_str())))
        .collect();
    format!("{{{}}}", parts.join(","))
}

// ---------- the post ----------

/// One part of a multipart post: a text value, or a file (only its size matters here).
#[derive(Debug, PartialEq)]
pub enum PartValue {
    Text(String),
    File { size: usize },
}

/// `request.formData()` for the posts a browser's `FormData` sends: Unsure on anything else.
pub fn parse_multipart(content_type: &str, body: &[u8]) -> Result<Vec<(String, PartValue)>, Unsure> {
    static CT: OnceLock<Regex> = OnceLock::new();
    let ct = CT.get_or_init(|| Regex::new(r"(?i)^multipart/form-data; ?boundary=([A-Za-z0-9'()+_,./:=?-]{1,70})$").unwrap());
    let boundary = ct.captures(content_type.trim()).map(|c| c[1].to_string()).ok_or(Unsure("forms:content-type"))?;
    if boundary.ends_with(' ') {
        return Err(Unsure("forms:content-type"));
    }
    static DISP: OnceLock<Regex> = OnceLock::new();
    let disp = DISP.get_or_init(|| Regex::new(r#"^form-data; name="([ !#$&-\[\]-~]*)"(?:; filename="([^"\\\r\n]*)")?$"#).unwrap());
    let delim = format!("--{boundary}").into_bytes();
    let find = |hay: &[u8], needle: &[u8], from: usize| -> Option<usize> {
        if needle.len() > hay.len() {
            return None;
        }
        (from..=hay.len() - needle.len()).find(|&i| &hay[i..i + needle.len()] == needle)
    };
    let bad = Unsure("forms:multipart");
    if !body.starts_with(&delim) {
        return Err(bad);
    }
    let mut at = delim.len();
    let mut out = Vec::new();
    let mut next_delim = b"\r\n".to_vec();
    next_delim.extend_from_slice(&delim);
    loop {
        // After a delimiter: CRLF and a part, or `--` and the end.
        if body[at..].starts_with(b"--") {
            let rest = &body[at + 2..];
            return if rest.is_empty() || rest == b"\r\n" { Ok(out) } else { Err(bad) };
        }
        if !body[at..].starts_with(b"\r\n") {
            return Err(bad);
        }
        at += 2;
        let head_end = find(body, b"\r\n\r\n", at).ok_or(Unsure("forms:multipart"))?;
        let head = std::str::from_utf8(&body[at..head_end]).map_err(|_| Unsure("forms:multipart"))?;
        let mut name: Option<String> = None;
        let mut file = false;
        let mut typed = false;
        for line in head.split("\r\n") {
            let (k, v) = line.split_once(':').ok_or(Unsure("forms:multipart"))?;
            let v = v.trim_matches(' ');
            match k.to_ascii_lowercase().as_str() {
                "content-disposition" if name.is_none() => {
                    let c = disp.captures(v).ok_or(Unsure("forms:part-name"))?;
                    name = Some(c[1].to_string());
                    file = c.get(2).is_some();
                }
                "content-type" if !typed => typed = true,
                _ => return Err(Unsure("forms:part-header")),
            }
        }
        let name = name.ok_or(Unsure("forms:multipart"))?;
        if typed && !file {
            return Err(Unsure("forms:part-type"));
        }
        let start = head_end + 4;
        let end = find(body, &next_delim, start).ok_or(Unsure("forms:multipart"))?;
        let data = &body[start..end];
        let value = if file {
            PartValue::File { size: data.len() }
        } else {
            if data.starts_with(&[0xEF, 0xBB, 0xBF]) {
                return Err(Unsure("forms:bom"));
            }
            PartValue::Text(String::from_utf8(data.to_vec()).map_err(|_| Unsure("forms:utf8"))?)
        };
        out.push((name, value));
        at = end + next_delim.len();
    }
}

// ---------- the form ----------

#[derive(Clone, Debug)]
pub struct Field {
    pub key: String,
    pub label: String,
    pub kind: String,
    pub help: Option<String>,
    pub required: bool,
    pub options: Vec<String>,
}

/// The stored field list, when every row is shaped as `cleanFields` writes it.
pub fn read_fields(v: &Value) -> Result<Vec<Field>, Unsure> {
    let bad = Unsure("forms:fields");
    let rows = v.as_array().ok_or(Unsure("forms:fields"))?;
    let mut out = Vec::new();
    for r in rows {
        let o = r.as_object().ok_or(Unsure("forms:fields"))?;
        let s = |k: &str| -> Result<Option<String>, Unsure> {
            match o.get(k) {
                None => Ok(None),
                Some(Value::String(x)) => Ok(Some(x.clone())),
                Some(_) => Err(Unsure("forms:fields")),
            }
        };
        let key = s("key")?.ok_or(Unsure("forms:fields"))?;
        let label = s("label")?.ok_or(Unsure("forms:fields"))?;
        let kind = s("type")?.ok_or(Unsure("forms:fields"))?;
        if !FIELD_TYPES.contains(&kind.as_str()) {
            return Err(bad);
        }
        s("placeholder")?;
        let help = s("help")?;
        let required = match o.get("required") {
            None => false,
            Some(Value::Bool(b)) => *b,
            Some(_) => return Err(bad),
        };
        let options = match o.get("options") {
            None => vec![],
            Some(Value::Array(a)) => a.iter().map(|x| x.as_str().map(String::from).ok_or(Unsure("forms:fields"))).collect::<Result<_, _>>()?,
            Some(_) => return Err(bad),
        };
        for k in ["maxFiles", "maxFileMb"] {
            if o.get(k).is_some_and(|x| !x.is_number()) {
                return Err(bad);
            }
        }
        if PROTO_KEYS.contains(&key.as_str()) {
            return Err(Unsure("forms:key"));
        }
        out.push(Field { key, label, kind, help, required, options });
    }
    Ok(out)
}

/// `agreementText`: the words with each `{field_key}` of a typed field filled in.
fn agreement_text(field: &Field, fields: &[Field], values: &IndexMap<String, String>) -> Result<String, Unsure> {
    let words = match &field.help {
        Some(h) if !h.is_empty() => h.as_str(),
        _ => field.label.as_str(),
    };
    let typed: Vec<&str> = fields.iter().filter(|f| !matches!(f.kind.as_str(), "file" | "agreement" | "signature")).map(|f| f.key.as_str()).collect();
    let mut out = String::new();
    let mut last = 0;
    for c in blank_re().captures_iter(words) {
        let m = c.get(0).unwrap();
        out.push_str(&words[last..m.start()]);
        let key = &c[1];
        if typed.contains(&key) {
            let v = js_slice(js_trim(values.get(key).map(String::as_str).unwrap_or("")), TEXT_MAX)?;
            out.push_str(if v.is_empty() { "____" } else { v });
        } else {
            out.push_str(m.as_str());
        }
        last = m.end();
    }
    out.push_str(&words[last..]);
    Ok(out)
}

/// A JSON number zod's `z.number().int().min(0).max(max)` takes.
fn point_axis(v: &Value, max: f64) -> Option<i64> {
    let n = v.as_f64()?;
    (n.fract() == 0.0 && (0.0..=max).contains(&n)).then_some(n as i64)
}

pub enum Strokes {
    None,
    Bad,
    Drawn(Vec<Vec<[i64; 2]>>),
}

/// `readSignature` (with `SignatureSchema`).
pub fn read_signature(raw: Option<&str>) -> Result<Strokes, Unsure> {
    let v = js_trim(raw.unwrap_or(""));
    if v.is_empty() || v == "[]" {
        return Ok(Strokes::None);
    }
    if utf16_len(v) > SIGNATURE_CHARS {
        return Ok(Strokes::Bad);
    }
    let Ok(parsed) = serde_json::from_str::<Value>(v) else { return Ok(Strokes::Bad) };
    let Some(list) = parsed.as_array().filter(|a| (1..=STROKES_MAX).contains(&a.len())) else { return Ok(Strokes::Bad) };
    let mut strokes = Vec::new();
    for s in list {
        let Some(points) = s.as_array().filter(|a| (1..=STROKE_POINTS_MAX).contains(&a.len())) else { return Ok(Strokes::Bad) };
        let mut stroke = Vec::new();
        for p in points {
            let Some(xy) = p.as_array().filter(|a| a.len() == 2) else { return Ok(Strokes::Bad) };
            let (Some(x), Some(y)) = (point_axis(&xy[0], SIGNATURE_WIDTH), point_axis(&xy[1], SIGNATURE_HEIGHT)) else { return Ok(Strokes::Bad) };
            stroke.push([x, y]);
        }
        strokes.push(stroke);
    }
    if strokes.iter().map(Vec::len).sum::<usize>() > POINTS_MAX {
        return Ok(Strokes::Bad);
    }
    let mut ink = 0.0f64;
    for s in &strokes {
        for w in s.windows(2) {
            ink += ((w[1][0] - w[0][0]) as f64).hypot((w[1][1] - w[0][1]) as f64);
        }
    }
    // `Math.hypot` may round a last bit differently: so close to the line, Next decides.
    if (ink - INK_MIN).abs() < 1e-6 {
        return Err(Unsure("forms:ink"));
    }
    Ok(if ink >= INK_MIN { Strokes::Drawn(strokes) } else { Strokes::Bad })
}

/// `signatureError`.
fn signature_error(field: &Field, strokes: &Strokes, name: Option<&str>) -> Option<&'static str> {
    let who = js_trim(name.unwrap_or(""));
    match strokes {
        Strokes::None if who.is_empty() => field.required.then_some("signature"),
        Strokes::None | Strokes::Bad => Some("signature"),
        Strokes::Drawn(_) if utf16_len(who) < 2 => Some("signatureName"),
        Strokes::Drawn(_) => None,
    }
}

/// `answerError` for the typed fields and agreements.
fn answer_error(field: &Field, value: &str) -> Result<Option<&'static str>, Unsure> {
    if field.kind == "agreement" {
        return Ok((field.required && js_trim(value) != AGREED).then_some("agree"));
    }
    let v = js_trim(value);
    if v.is_empty() {
        return Ok(field.required.then_some("required"));
    }
    Ok(match field.kind.as_str() {
        "email" if !email_re().is_match(v) => Some("email"),
        "phone" if !phone_re().is_match(v) => Some("phone"),
        "url" => {
            if !v.is_ascii() {
                return Err(Unsure("forms:url"));
            }
            match url::Url::parse(v) {
                Ok(u) if u.scheme() == "https" || u.scheme() == "http" => None,
                _ => Some("url"),
            }
        }
        "select" if !field.options.iter().any(|o| o == v) => Some("choice"),
        _ => None,
    })
}

pub enum Checked {
    Ok(IndexMap<String, Value>),
    Invalid(IndexMap<String, String>),
}

/// `checkSubmission` for a post without files (`at` is `now.toISOString()`).
pub fn check_submission(fields: &[Field], values: &IndexMap<String, String>, at: &str) -> Result<Checked, Unsure> {
    let mut errors: IndexMap<String, String> = IndexMap::new();
    let mut data: IndexMap<String, Value> = IndexMap::new();
    let get = |k: &str| values.get(k).map(String::as_str);
    for field in fields {
        match field.kind.as_str() {
            "file" => {
                if field.required {
                    errors.insert(field.key.clone(), "required".into());
                }
            }
            "signature" => {
                let name = get(&format!("{}.name", field.key));
                let strokes = read_signature(get(&field.key))?;
                match signature_error(field, &strokes, name) {
                    Some(e) => {
                        errors.insert(field.key.clone(), e.into());
                    }
                    None => {
                        if let Strokes::Drawn(s) = strokes {
                            let who = js_slice(js_trim(name.unwrap_or("")), SIGNER_NAME_MAX)?;
                            data.insert(field.key.clone(), json!({ "name": who, "strokes": s, "at": at }));
                        }
                    }
                }
            }
            "agreement" => {
                let raw = get(&field.key).unwrap_or("");
                match answer_error(field, raw)? {
                    Some(e) => {
                        errors.insert(field.key.clone(), e.into());
                    }
                    None => {
                        if js_trim(raw) == AGREED {
                            let text = agreement_text(field, fields, values)?;
                            data.insert(field.key.clone(), json!({ "agreed": true, "text": text, "at": at }));
                        }
                    }
                }
            }
            kind => {
                let max = if kind == "textarea" { TEXTAREA_MAX } else { TEXT_MAX };
                let value = js_slice(js_trim(get(&field.key).unwrap_or("")), max)?;
                if let Some(e) = answer_error(field, value)? {
                    errors.insert(field.key.clone(), e.into());
                }
                if !value.is_empty() {
                    data.insert(field.key.clone(), Value::from(value));
                }
            }
        }
    }
    Ok(if errors.is_empty() { Checked::Ok(data) } else { Checked::Invalid(errors) })
}

/// `submitterOf`: the first name-like and the first email answer.
pub fn submitter_of(fields: &[Field], data: &IndexMap<String, Value>) -> Result<(String, String), Unsure> {
    let text_of = |k: &str| data.get(k).and_then(Value::as_str).unwrap_or("");
    let email = fields.iter().find(|f| f.kind == "email" && !text_of(&f.key).is_empty());
    let text: Vec<&Field> = fields.iter().filter(|f| f.kind == "text" && !text_of(&f.key).is_empty()).collect();
    let has = |f: &&&Field, words: &[&str]| {
        let l = f.label.to_ascii_lowercase();
        words.iter().any(|w| l.contains(w))
    };
    let named = text.iter().find(|f| has(f, &["person", "contact"])).or_else(|| text.iter().find(|f| has(f, &["name"]))).or(text.first());
    let name = js_slice(named.map_or("", |f| text_of(&f.key)), 200)?.to_string();
    let email = js_slice(email.map_or("", |f| text_of(&f.key)), 254)?.to_string();
    Ok((name, email))
}

/// `Response.json(result, { status })`.
fn answer(status: StatusCode, body: &str) -> Response {
    crate::text(status, "application/json", body.to_string())
}

/// The form page's slug rule (`FORM_PATH` in `lib/form-routing.ts`).
fn slug_ok(slug: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$").unwrap()).is_match(slug)
}

enum Outcome {
    Back(&'static str),
    Answer(StatusCode, String),
}

/// `POST forms/<slug>/submit`.
pub(super) async fn submit(ctx: &Ctx, slug: &str, body: &[u8]) -> Result<Response, AnyErr> {
    if !slug_ok(slug) {
        return Ok(fallback("forms:slug"));
    }
    let ct = ctx.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let parts = match parse_multipart(ct, body) {
        Ok(p) => p,
        Err(Unsure(why)) => return Ok(fallback(why)),
    };
    // Files go to the store's private storage, which only Next writes.
    if parts.iter().any(|(_, v)| matches!(v, PartValue::File { size } if *size > 0)) {
        return Ok(fallback("forms:files"));
    }
    let mut values: IndexMap<String, String> = IndexMap::new();
    for (k, v) in &parts {
        if PROTO_KEYS.contains(&k.as_str()) {
            return Ok(fallback("forms:key"));
        }
        if let PartValue::Text(t) = v {
            values.insert(k.clone(), t.clone());
        }
    }
    let trapped = parts.iter().find(|(k, _)| k == HONEYPOT).is_some_and(|(_, v)| matches!(v, PartValue::Text(t) if !js_trim(t).is_empty()));
    let ip = ratelimit::client_ip(Some(&ctx.headers));
    let store = ctx.store;
    let at = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    let c = ctx.st.pool.get().await?;
    let out: Result<Outcome, AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        // Read first: a form Rust is unsure of goes to Next before the post is counted.
        let apps: Option<Value> = tx.query("select apps from store where store.id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
        let installed = apps_settings(&apps.unwrap_or(Value::Null)).0.iter().any(|i| i == FORMS_ID);
        let row = if installed {
            tx.query("select id, fields, status from custom_form where slug = $1 and status <> 'draft'", &[&slug]).await?
        } else {
            vec![]
        };
        if row.len() > 1 {
            return Ok(Outcome::Back("forms:rows"));
        }
        let form = match row.first() {
            Some(r) => {
                let id: uuid::Uuid = r.get(0);
                let fields: Value = r.get(1);
                let status: String = r.get(2);
                match read_fields(&fields) {
                    Ok(f) => Some((id, f, status)),
                    Err(Unsure(why)) => return Ok(Outcome::Back(why)),
                }
            }
            None => None,
        };
        let checked = match &form {
            Some((_, fields, status)) if status == "active" => match check_submission(fields, &values, &at) {
                Ok(c) => Some(c),
                Err(Unsure(why)) => return Ok(Outcome::Back(why)),
            },
            _ => None,
        };
        let who = match (&form, &checked) {
            (Some((_, fields, _)), Some(Checked::Ok(data))) => match submitter_of(fields, data) {
                Ok(w) => Some(w),
                Err(Unsure(why)) => return Ok(Outcome::Back(why)),
            },
            _ => None,
        };
        let verdict = match ratelimit::hit(format!("ratelimit:custom-form:ip:{store}:{ip}"), RULE_LIMIT, RULE_WINDOW_MS).await {
            Ok(v) => v,
            Err(_) => return Ok(Outcome::Back("forms:redis")),
        };
        if !verdict.ok {
            return Ok(Outcome::Answer(StatusCode::TOO_MANY_REQUESTS, r#"{"ok":false,"error":"limited"}"#.into()));
        }
        if trapped {
            return Ok(Outcome::Answer(StatusCode::OK, r#"{"ok":true}"#.into()));
        }
        let closed = || Outcome::Answer(StatusCode::UNPROCESSABLE_ENTITY, r#"{"ok":false,"error":"closed"}"#.into());
        let (Some((form_id, _, _)), Some(checked)) = (form, checked) else { return Ok(closed()) };
        let data = match checked {
            Checked::Invalid(errors) => {
                let body = format!(r#"{{"ok":false,"error":"invalid","fields":{}}}"#, js_object(&errors));
                return Ok(Outcome::Answer(StatusCode::UNPROCESSABLE_ENTITY, body));
            }
            Checked::Ok(data) => data,
        };
        let (name, email) = who.unwrap_or_default();
        let data = Value::Object(data.into_iter().collect());
        let sql = format!(
            "insert into custom_form_submission (id, store_id, form_id, data, files, submitter_name, submitter_email, ip) \
             values ({}, $1, $2, $3::jsonb, '[]'::jsonb, $4, $5, $6) returning id",
            super::NEW_ID
        );
        let id: uuid::Uuid = tx.query(&sql, &[&tx.store, &form_id, &data, &name, &email, &ip]).await?[0].get(0);
        let payload = json!({ "formSubmissionId": id.to_string() });
        let sql = format!("insert into outbox_event (id, store_id, type, payload) values ({}, $1, $2, $3)", super::NEW_ID);
        tx.execute(&sql, &[&tx.store, &"forms.submission_received", &payload]).await?;
        Ok(Outcome::Answer(StatusCode::OK, r#"{"ok":true}"#.into()))
    });
    Ok(match out? {
        Outcome::Back(why) => fallback(why),
        Outcome::Answer(status, body) => answer(status, &body),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(key: &str, kind: &str, required: bool) -> Field {
        Field { key: key.into(), label: key.into(), kind: kind.into(), help: None, required, options: vec![] }
    }

    #[test]
    fn multipart_like_a_browser() {
        let body = b"--XyZ\r\nContent-Disposition: form-data; name=\"a\"\r\n\r\nhello\r\nthere\r\n--XyZ\r\nContent-Disposition: form-data; name=\"f\"; filename=\"\"\r\nContent-Type: application/octet-stream\r\n\r\n\r\n--XyZ--\r\n";
        let parts = parse_multipart("multipart/form-data; boundary=XyZ", body).unwrap();
        assert_eq!(parts, vec![("a".into(), PartValue::Text("hello\r\nthere".into())), ("f".into(), PartValue::File { size: 0 })]);
        assert!(parse_multipart("application/x-www-form-urlencoded", b"a=b").is_err());
        let typed = b"--XyZ\r\nContent-Disposition: form-data; name=\"a\"\r\nContent-Type: text/plain\r\n\r\nx\r\n--XyZ--";
        assert!(parse_multipart("multipart/form-data; boundary=XyZ", typed).is_err());
        let pct = b"--XyZ\r\nContent-Disposition: form-data; name=\"a%22\"\r\n\r\nx\r\n--XyZ--";
        assert!(parse_multipart("multipart/form-data; boundary=XyZ", pct).is_err());
    }

    #[test]
    fn errors_keep_js_key_order() {
        let mut m = IndexMap::new();
        m.insert("b".to_string(), "x".to_string());
        m.insert("10".to_string(), "y".to_string());
        m.insert("2".to_string(), "z".to_string());
        m.insert("01".to_string(), "w".to_string());
        assert_eq!(js_object(&m), r#"{"2":"z","10":"y","b":"x","01":"w"}"#);
    }

    #[test]
    fn answers_like_ts() {
        let email = field("e", "email", false);
        assert_eq!(answer_error(&email, "a@b.c").unwrap(), None);
        assert_eq!(answer_error(&email, "a@b").unwrap(), Some("email"));
        assert_eq!(answer_error(&email, "a b@c.d").unwrap(), Some("email"));
        let phone = field("p", "phone", true);
        assert_eq!(answer_error(&phone, "  ").unwrap(), Some("required"));
        assert_eq!(answer_error(&phone, "+91 98765-43210").unwrap(), None);
        assert_eq!(answer_error(&phone, "12345").unwrap(), Some("phone"));
        let url = field("u", "url", false);
        assert_eq!(answer_error(&url, "https://a.b/x").unwrap(), None);
        assert_eq!(answer_error(&url, "ftp://a.b").unwrap(), Some("url"));
        assert_eq!(answer_error(&url, "a.b").unwrap(), Some("url"));
        assert!(answer_error(&url, "https://é.fr").is_err());
        let agree = field("ok", "agreement", true);
        assert_eq!(answer_error(&agree, "yes").unwrap(), None);
        assert_eq!(answer_error(&agree, "no").unwrap(), Some("agree"));
    }

    #[test]
    fn agreement_words_fill_in() {
        let mut f = field("ok", "agreement", true);
        f.help = Some("I, {name}, agree for {company} and {ok} {missing}".into());
        let fields = vec![field("name", "text", false), field("company", "text", false), f.clone()];
        let mut v = IndexMap::new();
        v.insert("name".to_string(), "  Asha ".to_string());
        assert_eq!(agreement_text(&f, &fields, &v).unwrap(), "I, Asha, agree for ____ and {ok} {missing}");
    }

    #[test]
    fn signatures_like_contracts() {
        assert!(matches!(read_signature(Some(" [] ")).unwrap(), Strokes::None));
        assert!(matches!(read_signature(Some("[[[0,0],[100,0]]]")).unwrap(), Strokes::Drawn(_)));
        assert!(matches!(read_signature(Some("[[[0,0],[10,0]]]")).unwrap(), Strokes::Bad));
        assert!(matches!(read_signature(Some("[[[0,0],[601,0]]]")).unwrap(), Strokes::Bad));
        assert!(matches!(read_signature(Some("[[[0,0,1],[100,0]]]")).unwrap(), Strokes::Bad));
        assert!(matches!(read_signature(Some("[[[0.0,0],[1e2,0]]]")).unwrap(), Strokes::Drawn(_)));
        assert!(read_signature(Some("[[[0,0],[80,0]]]")).is_err());
    }

    #[test]
    fn surrogate_cut_hands_back() {
        let s = format!("{}😀", "a".repeat(499));
        assert!(js_slice(&s, 500).is_err());
        assert_eq!(js_slice("abc", 2).unwrap(), "ab");
    }
}
