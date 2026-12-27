//! The theme's settings as Liquid reads them (`settings`): core theme-import/settings-values.ts
//! `liquidSettings` over the theme's `config/settings_schema.json` and its imported
//! `settings_data` (`theme_import.settings`).
use super::db::Tx;
use super::drops;
use super::model::ImageData;
use super::{AnyErr, LazyData};
use serde_json::{json, Map, Value};
use uuid::Uuid;

/// The theme files a page's data needs: the settings schema and the imported settings.
pub struct ThemeSettings {
    pub schema: Vec<Value>,
    pub values: Map<String, Value>,
}

/// `stripJsonComments`.
pub fn strip_json_comments(text: &str) -> String {
    let c: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut in_string = false;
    let mut i = 0;
    while i < c.len() {
        let ch = c[i];
        let next = c.get(i + 1).copied();
        if in_string {
            out.push(ch);
            if ch == '\\' {
                if let Some(n) = next {
                    out.push(n);
                }
                i += 1;
            } else if ch == '"' {
                in_string = false;
            }
        } else if ch == '"' {
            in_string = true;
            out.push(ch);
        } else if ch == '/' && next == Some('*') {
            let end = (i + 2..c.len().saturating_sub(1)).find(|&j| c[j] == '*' && c[j + 1] == '/');
            i = match end {
                Some(e) => e + 1,
                None => c.len(),
            };
        } else if ch == '/' && next == Some('/') {
            let end = (i + 2..c.len()).find(|&j| c[j] == '\n');
            i = match end {
                Some(e) => e - 1,
                None => c.len(),
            };
        } else {
            out.push(ch);
        }
        i += 1;
    }
    out
}

/// `parseThemeJson`: JSON with comments and trailing commas.
pub fn parse_theme_json(text: &str) -> Option<Value> {
    let clean = strip_json_comments(text);
    serde_json::from_str(&clean).ok().or_else(|| {
        let re = regex::Regex::new(r",(\s*[}\]])").unwrap();
        serde_json::from_str(&re.replace_all(&clean, "$1")).ok()
    })
}

pub async fn load(tx: &Tx<'_>, theme: Uuid) -> Result<ThemeSettings, AnyErr> {
    let rows = tx
        .query(
            "select body from theme_file where theme_id = $1 and path = 'config/settings_schema.json' and encoding = 'utf8'",
            &[&theme],
        )
        .await?;
    let schema = rows
        .first()
        .and_then(|r| parse_theme_json(&r.get::<_, String>(0)))
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default();
    let rows = tx.query("select settings from theme_import where theme_id = $1", &[&theme]).await?;
    let values = rows.first().and_then(|r| r.get::<_, Option<Value>>(0)).and_then(|v| v.as_object().cloned()).unwrap_or_default();
    Ok(ThemeSettings { schema, values })
}

fn is_value_setting(s: &Value) -> bool {
    s.get("id").is_some_and(Value::is_string) && !matches!(s.get("type").and_then(Value::as_str), Some("header") | Some("paragraph"))
}

/// `shopifyUrlToPath`.
pub fn shopify_url_to_path(value: &str) -> String {
    let Some(rest) = value.strip_prefix("shopify://") else { return value.to_string() };
    for kind in ["products", "collections", "pages", "blogs", "articles", "search", "policies"] {
        if let Some(r) = rest.strip_prefix(kind) {
            let r = r.strip_prefix('/').unwrap_or(r);
            return match kind {
                "search" => "/search".into(),
                "policies" => format!("/policies/{r}"),
                "articles" => format!("/blogs/{r}"),
                _ => format!("/{kind}/{r}"),
            };
        }
    }
    value.to_string()
}

fn video_url(value: &str) -> Value {
    if value.is_empty() {
        return Value::Null;
    }
    let yt = regex::Regex::new(r"(?:youtu\.be/|youtube\.com/(?:watch\?v=|embed/|shorts/))([\w-]{6,})").unwrap();
    if let Some(m) = yt.captures(value) {
        return json!({ "type": "youtube", "id": &m[1], "url": value });
    }
    let vimeo = regex::Regex::new(r"vimeo\.com/(?:video/)?(\d+)").unwrap();
    if let Some(m) = vimeo.captures(value) {
        return json!({ "type": "vimeo", "id": &m[1], "url": value });
    }
    json!({ "type": null, "id": null, "url": value })
}

fn library_image(url: &str, data: &dyn LazyData) -> Option<ImageData> {
    (url.starts_with("http://") || url.starts_with("https://")).then(|| data.image(url)).flatten().map(|i| (*i).clone())
}

fn handles_of(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| a.iter().filter_map(Value::as_str).filter(|s| !s.is_empty()).map(String::from).collect())
        .unwrap_or_default()
}

fn int(v: Option<&Value>) -> Option<i64> {
    v.and_then(Value::as_f64).map(|n| n as i64)
}

/// `liquidSettingValue`, printed as parity JSON.
fn setting_value(kind: &str, value: &Value, data: &dyn LazyData, theme: &Map<String, Value>) -> Value {
    let text = value.as_str().unwrap_or("");
    match kind {
        "image_picker" => {
            if let Some(o) = value.as_object().filter(|o| o.contains_key("url")) {
                let Some(url) = o.get("url").and_then(Value::as_str).filter(|u| !u.is_empty() && !u.starts_with("shopify://")) else {
                    return Value::Null;
                };
                let variants = o.get("variants").filter(|v| !v.is_null()).cloned();
                let known = if variants.is_some() { None } else { library_image(url, data) };
                return drops::image_or_null(Some(&ImageData {
                    url: url.into(),
                    alt: Some(o.get("alt").and_then(Value::as_str).unwrap_or("").into()),
                    width: int(o.get("width")).or(known.as_ref().and_then(|k| k.width)),
                    height: int(o.get("height")).or(known.as_ref().and_then(|k| k.height)),
                    id: None,
                    variants: variants.or(known.and_then(|k| k.variants)),
                }));
            }
            if text.is_empty() || text.starts_with("shopify://") {
                return Value::Null;
            }
            let known = library_image(text, data);
            drops::image_or_null(Some(&ImageData {
                url: text.into(),
                alt: None,
                width: known.as_ref().and_then(|k| k.width),
                height: known.as_ref().and_then(|k| k.height),
                id: None,
                variants: known.and_then(|k| k.variants),
            }))
        }
        "product" => (!text.is_empty()).then(|| data.product(text)).flatten().map(|p| drops::product(&p, data)).unwrap_or(Value::Null),
        "product_list" => Value::Array(handles_of(value).iter().filter_map(|h| data.product(h)).map(|p| drops::product(&p, data)).collect()),
        "collection" => (!text.is_empty())
            .then(|| data.collection(text))
            .flatten()
            .map(|c| drops::collection(&c, data, None, false))
            .unwrap_or(Value::Null),
        "collection_list" => Value::Array(
            handles_of(value).iter().filter_map(|h| data.collection(h)).map(|c| drops::collection(&c, data, None, false)).collect(),
        ),
        "link_list" => (!text.is_empty()).then(|| data.menu(text)).flatten().map(|m| drops::linklist(&m, data)).unwrap_or(Value::Null),
        "blog" => (!text.is_empty()).then(|| data.blog(text)).flatten().map(|b| drops::blog(&b)).unwrap_or(Value::Null),
        "article" => {
            let mut parts = text.split('/');
            let (b, a) = (parts.next().unwrap_or(""), parts.next());
            (!b.is_empty())
                .then(|| data.blog(b))
                .flatten()
                .and_then(|blog| blog.articles.iter().find(|x| Some(x.handle.as_str()) == a).map(drops::article))
                .unwrap_or(Value::Null)
        }
        "page" => (!text.is_empty()).then(|| data.page(text)).flatten().map(|p| drops::page(&p)).unwrap_or(Value::Null),
        "color" => if text.is_empty() { Value::Null } else { drops::color(text) },
        "color_scheme" => match theme.get("color_schemes").and_then(|s| s.get(text)) {
            Some(scheme) if scheme.is_object() || !scheme.is_null() => {
                drops::color_scheme(text, scheme.get("settings").unwrap_or(&Value::Null))
            }
            _ => json!(text),
        },
        "color_scheme_group" => Value::Array(
            value
                .as_object()
                .map(|m| m.iter().map(|(id, s)| drops::color_scheme(id, s.get("settings").unwrap_or(&Value::Null))).collect())
                .unwrap_or_default(),
        ),
        "font_picker" => if text.is_empty() { Value::Null } else { drops::font(text) },
        "url" => if text.is_empty() { Value::Null } else { json!(shopify_url_to_path(text)) },
        "video_url" => video_url(text),
        "video" => {
            let Some(url) = value.get("url").and_then(Value::as_str).filter(|u| !u.is_empty()) else { return Value::Null };
            let mobile = value.get("mobileUrl").and_then(Value::as_str);
            let poster = value.get("poster").filter(|p| p.is_object()).and_then(|p| {
                let url = p.get("url").and_then(Value::as_str)?.to_string();
                let mut img = ImageData {
                    url: url.clone(),
                    alt: p.get("alt").and_then(Value::as_str).map(String::from),
                    width: int(p.get("width")),
                    height: int(p.get("height")),
                    id: p.get("id").and_then(Value::as_str).map(String::from),
                    variants: p.get("variants").filter(|v| !v.is_null()).cloned(),
                };
                // `withCopies`: a poster without sized copies borrows the library's.
                if !url.is_empty() && img.variants.is_none() {
                    if let Some(k) = library_image(&url, data) {
                        img.width = img.width.or(k.width);
                        img.height = img.height.or(k.height);
                        img.variants = k.variants;
                    }
                }
                Some(img)
            });
            drops::video(url, mobile, poster.as_ref())
        }
        "metaobject" | "metaobject_list" => Value::Null,
        _ => value.clone(),
    }
}

/// `isDynamicSource`: a `{{ product.x }}`-style value, rendered per section, kept raw here.
fn is_dynamic(v: &Value) -> bool {
    let re = regex::Regex::new(r"\{\{\s*(?:closest|product|collection|article|blog|page)\b").unwrap();
    v.as_str().is_some_and(|s| re.is_match(s) && !s.contains("{%"))
}

/// `liquidSettings`.
pub fn liquid_settings(t: &ThemeSettings, data: &dyn LazyData) -> Value {
    let schema: Vec<&Value> = t.schema.iter().flat_map(|g| g.get("settings").and_then(Value::as_array).into_iter().flatten()).collect();
    let mut merged = Map::new();
    for s in &schema {
        if !is_value_setting(s) {
            continue;
        }
        let id = s["id"].as_str().unwrap_or("").to_string();
        match s.get("default") {
            Some(d) => {
                merged.insert(id, d.clone());
            }
            None if s.get("type").and_then(Value::as_str) == Some("checkbox") => {
                merged.insert(id, json!(false));
            }
            None => {}
        }
    }
    for (k, v) in &t.values {
        merged.insert(k.clone(), v.clone());
    }
    let mut out = merged.clone();
    for s in schema.iter().filter(|s| is_value_setting(s)) {
        let id = s["id"].as_str().unwrap_or("");
        let value = merged.get(id).cloned().unwrap_or(Value::Null);
        if !is_dynamic(&value) {
            let kind = s.get("type").and_then(Value::as_str).unwrap_or("");
            let v = setting_value(kind, &value, data, &t.values);
            // An undefined value prints as nothing: a key whose value is undefined is left out.
            if v.is_null() && !merged.contains_key(id) && !matches!(kind, "image_picker" | "product" | "collection" | "link_list" | "blog" | "article" | "page" | "color" | "font_picker" | "url" | "video_url" | "video" | "metaobject" | "metaobject_list") {
                out.remove(id);
            } else {
                out.insert(id.to_string(), v);
            }
        }
    }
    Value::Object(out)
}
