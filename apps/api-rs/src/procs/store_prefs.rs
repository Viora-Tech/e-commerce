//! `store.getPreorder` (core `parsePreorderStoreSettings`) and `store.getPreferences` (core
//! `parsePreferences`: Online Store › Preferences, each part falling back on its own). The Zod
//! schemas are written out by hand here; keep them in step with
//! core/src/preorder/store-settings.ts and core/src/online-store/preferences.ts.
use super::{query_opt_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use regex::Regex;
use serde_json::{Map, Value};
use std::sync::OnceLock;

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// A key of a `z.object`: Ok(None) when absent (undefined), Err(()) on a JSON null.
fn key<'a>(o: &'a Map<String, Value>, k: &str) -> Option<&'a Value> {
    o.get(k)
}

/// `z.number().int().min(lo).max(hi)`.
fn int(v: &Value, lo: i64, hi: i64) -> Result<i64, ()> {
    let f = v.as_f64().ok_or(())?;
    if f.fract() != 0.0 || f < lo as f64 || f > hi as f64 {
        return Err(());
    }
    Ok(f as i64)
}

/// `z.string().trim().max(max)` with a default for undefined.
fn trimmed(o: &Map<String, Value>, k: &str, max: usize) -> Result<String, ()> {
    match key(o, k) {
        None => Ok(String::new()),
        Some(Value::String(s)) => {
            let t = js_trim(s);
            if len16(t) > max {
                Err(())
            } else {
                Ok(t.to_string())
            }
        }
        Some(_) => Err(()),
    }
}

fn boolean(o: &Map<String, Value>, k: &str, default: bool) -> Result<bool, ()> {
    match key(o, k) {
        None => Ok(default),
        Some(Value::Bool(b)) => Ok(*b),
        Some(_) => Err(()),
    }
}

async fn store_column(ctx: &Ctx<'_>, sql: &str) -> R<Option<Value>> {
    Ok(query_opt_c(ctx, sql, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get::<_, Option<Value>>(0)))
}

// ---------------------------------------------------------------- pre-order

pub(super) fn preorder(raw: Option<&Value>) -> Result<V, ()> {
    let empty = Map::new();
    let o = match raw {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(o)) => o,
        Some(_) => return Err(()),
    };
    let auto = match key(o, "autoRequestDaysBeforeShip") {
        None | Some(Value::Null) => V::Null,
        Some(v) => V::I(int(v, 0, 90)?),
    };
    let mut days: Vec<i64> = match key(o, "reminderDays") {
        None => vec![3, 6],
        Some(Value::Array(a)) if a.len() <= 2 => a.iter().map(|x| int(x, 1, 90)).collect::<Result<_, _>>()?,
        Some(_) => return Err(()),
    };
    days.sort();
    days.dedup();
    let action = match key(o, "unpaidAction") {
        None => "none".to_string(),
        Some(Value::String(s)) if ["none", "cancel_refund", "cancel_keep"].contains(&s.as_str()) => s.clone(),
        Some(_) => return Err(()),
    };
    let within = match key(o, "payWithinDays") {
        None => 10,
        Some(v) => int(v, 1, 90)?,
    };
    let note = match key(o, "note") {
        None | Some(Value::Null) => V::Null,
        Some(Value::String(s)) => {
            let t = js_trim(s);
            if len16(t) > 500 {
                return Err(());
            }
            V::S(t.to_string())
        }
        Some(_) => return Err(()),
    };
    Ok(V::obj()
        .set("autoRequestDaysBeforeShip", auto)
        .set("reminderDays", V::A(days.into_iter().map(V::I).collect()))
        .set("unpaidAction", action)
        .set("payWithinDays", within)
        .set("note", note)
        .build())
}

/// `store.getPreorder`.
pub async fn get_preorder(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let raw = store_column(ctx, r#"select "preorder" from "store" where "store"."id" = $1"#).await?;
    Ok(preorder(raw.as_ref()).unwrap_or_else(|_| preorder(None).expect("defaults")))
}

// ---------------------------------------------------------------- preferences

struct Res {
    ga4: Regex,
    gtm: Regex,
    pixel: Regex,
    ads: Regex,
    token: Regex,
    tag: Regex,
    url: Regex,
}

fn res() -> &'static Res {
    static R: OnceLock<Res> = OnceLock::new();
    R.get_or_init(|| Res {
        ga4: Regex::new(r"^G-[A-Z0-9]{4,12}$").expect("re"),
        gtm: Regex::new(r"^GTM-[A-Z0-9]{4,10}$").expect("re"),
        pixel: Regex::new(r"^[0-9]{10,20}$").expect("re"),
        ads: Regex::new(r"^AW-[0-9]{6,12}$").expect("re"),
        token: Regex::new(r"^[A-Za-z0-9_.:=+/-]{4,120}$").expect("re"),
        tag: Regex::new(r#"(?i)content\s*=\s*["']([^"']*)["']"#).expect("re"),
        url: Regex::new(r"^(https?://|/[^/])").expect("re"),
    })
}

/// `trackingId(pattern, …, upper).default('')`.
fn tracking_id(o: &Map<String, Value>, k: &str, re: &Regex, upper: bool) -> Result<String, ()> {
    match key(o, k) {
        None => Ok(String::new()),
        Some(Value::String(s)) => {
            let t = js_trim(s);
            let t = if upper { t.to_uppercase() } else { t.to_string() };
            if t.is_empty() || re.is_match(&t) {
                Ok(t)
            } else {
                Err(())
            }
        }
        Some(_) => Err(()),
    }
}

/// `verificationToken.default('')`: the pasted meta tag's `content`, or the token itself.
fn verification(o: &Map<String, Value>, k: &str) -> Result<String, ()> {
    match key(o, k) {
        None => Ok(String::new()),
        Some(Value::String(s)) => {
            let picked = res().tag.captures(s).and_then(|c| c.get(1)).map(|m| m.as_str()).unwrap_or(s);
            let t = js_trim(picked);
            if t.is_empty() || res().token.is_match(t) {
                Ok(t.to_string())
            } else {
                Err(())
            }
        }
        Some(_) => Err(()),
    }
}

/// One part with `.prefault({})`: undefined parses as `{}`; anything not an object fails.
fn part(v: Option<&Value>, f: impl Fn(&Map<String, Value>) -> Result<V, ()>) -> Result<V, ()> {
    match v {
        None => f(&Map::new()),
        Some(Value::Object(o)) => f(o),
        Some(_) => Err(()),
    }
}

fn seo(o: &Map<String, Value>) -> Result<V, ()> {
    let image = match key(o, "image") {
        None | Some(Value::Null) => V::Null,
        Some(Value::Object(m)) => {
            let id = match m.get("mediaId") {
                Some(Value::String(s)) if !s.is_empty() => s.clone(),
                _ => return Err(()),
            };
            let url = match m.get("url") {
                Some(Value::String(s)) if res().url.is_match(s) || s == "/" => s.clone(),
                _ => return Err(()),
            };
            V::obj().set("mediaId", id).set("url", url).build()
        }
        Some(_) => return Err(()),
    };
    Ok(V::obj()
        .set("title", trimmed(o, "title", 70)?)
        .set("description", trimmed(o, "description", 320)?)
        .set("image", image)
        .set("imageAlt", trimmed(o, "imageAlt", 200)?)
        .build())
}

fn password(o: &Map<String, Value>) -> Result<V, ()> {
    let enabled = boolean(o, "enabled", false)?;
    let pw = match key(o, "password") {
        None => String::new(),
        Some(Value::String(s)) if len16(s) <= 100 => s.clone(),
        Some(_) => return Err(()),
    };
    let message = trimmed(o, "message", 500)?;
    if enabled && len16(js_trim(&pw)) < 4 {
        return Err(());
    }
    Ok(V::obj().set("enabled", enabled).set("password", pw).set("message", message).build())
}

fn tracking(o: &Map<String, Value>) -> Result<V, ()> {
    let r = res();
    Ok(V::obj()
        .set("ga4", tracking_id(o, "ga4", &r.ga4, true)?)
        .set("gtm", tracking_id(o, "gtm", &r.gtm, true)?)
        .set("metaPixel", tracking_id(o, "metaPixel", &r.pixel, false)?)
        .set("googleAds", tracking_id(o, "googleAds", &r.ads, true)?)
        .build())
}

fn defaults_of(f: fn(&Map<String, Value>) -> Result<V, ()>) -> V {
    f(&Map::new()).expect("part defaults")
}

/// `parsePreferences(raw)`: each part parsed on its own, its defaults when it fails (the whole
/// parse succeeding is the case where every part does).
fn preferences(raw: Option<&Value>) -> V {
    let get = |k: &str| match raw {
        Some(Value::Object(o)) => o.get(k),
        _ => None,
    };
    let indexing = |o: &Map<String, Value>| -> Result<V, ()> {
        Ok(V::obj().set("searchEngines", boolean(o, "searchEngines", true)?).set("aiCrawlers", boolean(o, "aiCrawlers", true)?).build())
    };
    let verif = |o: &Map<String, Value>| -> Result<V, ()> {
        Ok(V::obj()
            .set("google", verification(o, "google")?)
            .set("bing", verification(o, "bing")?)
            .set("meta", verification(o, "meta")?)
            .set("pinterest", verification(o, "pinterest")?)
            .build())
    };
    let delivery = |o: &Map<String, Value>| -> Result<V, ()> {
        Ok(V::obj().set("plainHtml", boolean(o, "plainHtml", false)?).set("honoProduct", boolean(o, "honoProduct", false)?).build())
    };
    let feeds = |o: &Map<String, Value>| -> Result<V, ()> { Ok(V::obj().set("products", boolean(o, "products", false)?).build()) };
    let pricing = |o: &Map<String, Value>| -> Result<V, ()> { Ok(V::obj().set("lowestPrice30Days", boolean(o, "lowestPrice30Days", false)?).build()) };
    let editor = |o: &Map<String, Value>| -> Result<V, ()> {
        let engine = match key(o, "engine") {
            None => "puck".to_string(),
            Some(Value::String(s)) if s == "puck" || s == "own" => s.clone(),
            Some(_) => return Err(()),
        };
        Ok(V::obj().set("engine", engine).build())
    };
    let pick = |k: &str, f: &dyn Fn(&Map<String, Value>) -> Result<V, ()>| part(get(k), f).unwrap_or_else(|_| f(&Map::new()).expect("defaults"));
    V::obj()
        .set("seo", part(get("seo"), seo).unwrap_or_else(|_| defaults_of(seo)))
        .set("password", part(get("password"), password).unwrap_or_else(|_| defaults_of(password)))
        .set("tracking", part(get("tracking"), tracking).unwrap_or_else(|_| defaults_of(tracking)))
        .set("indexing", pick("indexing", &indexing))
        .set("verification", pick("verification", &verif))
        .set("delivery", pick("delivery", &delivery))
        .set("feeds", pick("feeds", &feeds))
        .set("editor", pick("editor", &editor))
        .set("pricing", pick("pricing", &pricing))
        .build()
}

/// `store.getPreferences`.
pub async fn get_preferences(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let raw = store_column(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#).await?;
    Ok(preferences(raw.as_ref()))
}

/// `parsePreferences` for other modules (writes, group B).
pub(super) fn preferences_of(raw: Option<&Value>) -> V {
    preferences(raw)
}

/// `StorePreferencesSchema.parse(input)` for a save: every part must parse (a part that fails is
/// Zod's 400 in TS), None otherwise. Unknown top-level keys are dropped like `z.object`.
pub(super) fn preferences_input(raw: &Value) -> Option<V> {
    let Value::Object(o) = raw else { return None };
    let get = |k: &str| o.get(k);
    let indexing = |o: &Map<String, Value>| -> Result<V, ()> {
        Ok(V::obj().set("searchEngines", boolean(o, "searchEngines", true)?).set("aiCrawlers", boolean(o, "aiCrawlers", true)?).build())
    };
    let verif = |o: &Map<String, Value>| -> Result<V, ()> {
        Ok(V::obj()
            .set("google", verification(o, "google")?)
            .set("bing", verification(o, "bing")?)
            .set("meta", verification(o, "meta")?)
            .set("pinterest", verification(o, "pinterest")?)
            .build())
    };
    let delivery = |o: &Map<String, Value>| -> Result<V, ()> {
        Ok(V::obj().set("plainHtml", boolean(o, "plainHtml", false)?).set("honoProduct", boolean(o, "honoProduct", false)?).build())
    };
    let feeds = |o: &Map<String, Value>| -> Result<V, ()> { Ok(V::obj().set("products", boolean(o, "products", false)?).build()) };
    let pricing = |o: &Map<String, Value>| -> Result<V, ()> { Ok(V::obj().set("lowestPrice30Days", boolean(o, "lowestPrice30Days", false)?).build()) };
    let editor = |o: &Map<String, Value>| -> Result<V, ()> {
        let engine = match key(o, "engine") {
            None => "puck".to_string(),
            Some(Value::String(s)) if s == "puck" || s == "own" => s.clone(),
            Some(_) => return Err(()),
        };
        Ok(V::obj().set("engine", engine).build())
    };
    Some(
        V::obj()
            .set("seo", part(get("seo"), seo).ok()?)
            .set("password", part(get("password"), password).ok()?)
            .set("tracking", part(get("tracking"), tracking).ok()?)
            .set("indexing", part(get("indexing"), indexing).ok()?)
            .set("verification", part(get("verification"), verif).ok()?)
            .set("delivery", part(get("delivery"), delivery).ok()?)
            .set("feeds", part(get("feeds"), feeds).ok()?)
            .set("editor", part(get("editor"), editor).ok()?)
            .set("pricing", part(get("pricing"), pricing).ok()?)
            .build(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn preorder_days_sorted_and_unique() {
        let v = preorder(Some(&json!({ "reminderDays": [6, 3] }))).unwrap();
        let V::O(f) = v else { panic!() };
        assert!(matches!(&f[1].1, V::A(a) if matches!(a[..], [V::I(3), V::I(6)])));
        assert!(preorder(Some(&json!({ "reminderDays": [1, 2, 3] }))).is_err());
        assert!(preorder(Some(&json!({ "payWithinDays": 0 }))).is_err());
    }

    #[test]
    fn verification_takes_meta_content() {
        let mut o = Map::new();
        o.insert("google".into(), json!(r#"<meta name="google-site-verification" content="abc_DEF-123" />"#));
        assert_eq!(verification(&o, "google").unwrap(), "abc_DEF-123");
    }
}
