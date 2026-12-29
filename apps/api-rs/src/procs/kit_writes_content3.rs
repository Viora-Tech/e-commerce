//! Writes, content 3: Settings → Notifications → Email branding (`saveBranding`, `resetBranding`,
//! answered with `emailBrandingOverview`) and the Themes library card (`present` with its signed
//! preview token) for `themes.rename` and `themes.duplicate`.
//!
//! What hands back, always before anything is written: a live imported (Liquid) theme (its logo
//! comes from the theme's own files), no SETTINGS_SECRET (no preview token), duplicating an
//! imported theme (its files are copied too), a theme name cut inside a surrogate pair, a cover
//! search meeting a numeric object key (JS walks those first).
use super::kit_writes_a::{back, now, parse_in, s_at, uuid_at};
use super::writes::{record_change, NEW_ID_SQL};
use super::zparse::{parse_or, safe_parse};
use super::{exec_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use uuid::Uuid;

/// `parseTheme(raw)`: ThemeSchema, else `defaultTheme`.
pub(super) fn parse_theme(raw: &Value) -> R<Value> {
    match safe_parse(zprog!("theme_settings"), raw).map_err(back)? {
        Some(v) => Ok(v),
        None => Ok(konst!("default_theme").clone()),
    }
}

/// JS `\s`.
pub(super) fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

// ---- Email branding ---------------------------------------------------------------------------

/// `emailImageUrl`: absolute http(s) as is, `//` as https, a root path on the shop; else null.
fn email_image_url(url: Option<&str>, shop: Option<&str>) -> Option<String> {
    let u = url?.trim_matches(js_space);
    if u.is_empty() {
        return None;
    }
    let low = u.to_ascii_lowercase();
    if low.starts_with("http://") || low.starts_with("https://") {
        return Some(u.to_string());
    }
    if u.starts_with("//") {
        return Some(format!("https:{u}"));
    }
    match shop {
        Some(s) if u.starts_with('/') => Some(format!("{}{u}", s.trim_end_matches('/'))),
        _ => None,
    }
}

fn opt(v: Option<&Value>) -> Value {
    v.cloned().unwrap_or(Value::Null)
}

/// `RESERVED` in theme-import/fields.ts: prop keys a setting id is stored under `setting_<id>`.
const RESERVED_PROPS: [&str; 10] = ["id", "puck", "editMode", "sectionType", "sectionKey", "_name", "blocks", "resolved", "_hidden", "_aboveFold"];

/// `urlOf` in theme-import/logo.ts: `{ url }` or a string, never `shopify://`, only a URL or a path.
fn liquid_url_of(v: Option<&Value>) -> Option<String> {
    let raw = match v {
        Some(Value::String(s)) => s.as_str(),
        Some(Value::Object(o)) => o.get("url").and_then(Value::as_str).unwrap_or(""),
        _ => "",
    };
    let u = super::input::js_trim(raw);
    if u.is_empty() || u.starts_with("shopify://") {
        return None;
    }
    let low = u.to_ascii_lowercase();
    (low.starts_with("http://") || low.starts_with("https://") || u.starts_with("//") || u.starts_with('/')).then(|| u.to_string())
}

/// The image_picker settings named like "logo" in a settings list.
fn logo_settings(list: Option<&Value>) -> Vec<String> {
    let re = regex::Regex::new(r"(?i)logo").expect("re");
    list.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|s| s.get("type").and_then(Value::as_str) == Some("image_picker"))
        .filter_map(|s| s.get("id").and_then(Value::as_str))
        .filter(|id| re.is_match(id))
        .map(str::to_string)
        .collect()
}

/// `{% schema %}…{% endschema %}` JSON of a section (`extractSchema`: the last close, the last open before it).
fn section_schema(text: &str) -> Option<Value> {
    let close_re = regex::Regex::new(r"\{%-?\s*endschema\s*-?%\}").expect("re");
    let open_re = regex::Regex::new(r"\{%-?\s*schema\s*-?%\}").expect("re");
    let close = close_re.find_iter(text).last()?;
    let open = open_re.find_iter(&text[..close.start()]).last()?;
    super::kit_writes_liquid::parse_theme_json(&text[open.end()..close.start()]).filter(Value::is_object)
}

/// `liquidLogo(tx)`: the live imported theme's header logo (`liquidThemeLogoUrl`), or None when the
/// theme is one of ours. Odd cases (no saved header, a non-text section file) hand back.
async fn liquid_logo_url(ctx: &Ctx<'_>, tid: &Uuid) -> R<Option<String>> {
    let Some(rec) = query_opt_c(ctx, r#"select "settings" from "theme_import" where "theme_import"."theme_id" = $1 limit 1"#, &[tid]).await? else {
        return Ok(None);
    };
    let settings: Value = rec.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let header = query_opt_c(
        ctx,
        r#"select "sections" from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."template" = 'header' and "theme_template"."suffix" = '')"#,
        &[tid],
    )
    .await?;
    let Some(header) = header else { return Err(back("imported theme without a saved header")) };
    let header: Value = header.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let Some(items) = header.get("content").and_then(Value::as_array) else { return Err(back("imported theme header not a template")) };
    let mut found: Vec<(String, String)> = Vec::new();
    for item in items {
        let props = item.get("props");
        let Some(kind) = props.and_then(|p| p.get("sectionType")).and_then(Value::as_str) else { continue };
        let path = format!("sections/{kind}.liquid");
        let file = query_opt_c(ctx, r#"select "body", "encoding" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."path" = $2)"#, &[tid, &path]).await?;
        let Some(file) = file else { continue };
        if file.get::<_, String>(1) != "utf8" {
            continue;
        }
        let schema = section_schema(&file.get::<_, String>(0));
        for id in logo_settings(schema.as_ref().and_then(|s| s.get("settings"))) {
            let key = if RESERVED_PROPS.contains(&id.as_str()) { format!("setting_{id}") } else { id.clone() };
            if let Some(url) = liquid_url_of(props.and_then(|p| p.get(&key))) {
                found.push((id, url));
            }
        }
    }
    let schema_file = query_opt_c(ctx, r#"select "body" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."path" = 'config/settings_schema.json' and "theme_file"."encoding" = 'utf8')"#, &[tid]).await?;
    let groups = schema_file.and_then(|f| super::kit_writes_liquid::parse_theme_json(&f.get::<_, String>(0))).unwrap_or(Value::Null);
    for g in groups.as_array().into_iter().flatten() {
        for id in logo_settings(g.get("settings")) {
            if let Some(url) = liquid_url_of(settings.get(&id)) {
                found.push((id, url));
            }
        }
    }
    let variant = regex::Regex::new(r"(?i)transparent|inverse|invert|mobile|sticky|footer|white|light|dark|alt|secondary").expect("re");
    Ok(found.iter().find(|(id, _)| !variant.is_match(id)).or(found.first()).map(|(_, u)| u.clone()))
}

/// The `theme` half of `emailBrandingOverview` (`themeEmailBrand`'s logo, width and colours).
pub(super) async fn theme_email_look(ctx: &Ctx<'_>) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let live = query_opt_c(ctx, r#"select "id", "settings" from "theme" where "theme"."role" = 'main'"#, &[]).await?;
    let store = query_opt_c(ctx, r#"select "theme", "preferences" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let mut liquid: Option<String> = None;
    let theme = match &live {
        Some(r) => {
            let tid: Uuid = r.get(0);
            liquid = liquid_logo_url(ctx, &tid).await?;
            parse_theme(&r.get::<_, Option<Value>>(1).unwrap_or(Value::Null))?
        }
        None => parse_theme(&store.as_ref().and_then(|s| s.get::<_, Option<Value>>(0)).unwrap_or(Value::Null))?,
    };
    let host = query_opt_c(
        ctx,
        r#"select "hostname" from "store_domain" where ("store_domain"."store_id" = $1 and "store_domain"."is_primary" = true and "store_domain"."status" = 'active')"#,
        &[&sid],
    )
    .await?;
    let shop = host.map(|h| format!("https://{}", h.get::<_, String>(0)));
    let brand = theme.get("brand");
    // An imported theme's own header logo first (`storeEmailLogo`).
    let mut logo = email_image_url(liquid.as_deref(), shop.as_deref());
    if logo.is_none() {
        logo = email_image_url(brand.and_then(|b| b.get("logo")).and_then(|l| l.get("url")).and_then(Value::as_str), shop.as_deref());
    }
    if logo.is_none() {
        let prefs: Value = store.as_ref().and_then(|s| s.get::<_, Option<Value>>(1)).unwrap_or(Value::Null);
        let raw = match &prefs {
            Value::Object(o) => o.get("checkout").cloned().filter(|v| !v.is_null()).unwrap_or(json!({})),
            _ => json!({}),
        };
        let checkout = parse_or(zprog!("checkout_settings"), &raw, &json!({})).map_err(back)?;
        let url = checkout.get("branding").and_then(|b| b.get("logo")).and_then(|l| l.get("url")).and_then(Value::as_str);
        logo = email_image_url(url, shop.as_deref());
    }
    let schemes = theme.get("schemes").and_then(Value::as_array).cloned().unwrap_or_default();
    let light = theme.get("lightScheme");
    let scheme = schemes.iter().find(|s| light.is_some() && s.get("id") == light).or_else(|| schemes.first());
    Ok(V::obj()
        .set("logoUrl", logo.map(Value::String).unwrap_or(Value::Null))
        .set("logoWidth", opt(brand.and_then(|b| b.get("logoWidth"))))
        .set("colour", opt(scheme.and_then(|s| s.get("button"))))
        .set("onColour", opt(scheme.and_then(|s| s.get("buttonText"))))
        .build())
}

/// `savedEmailBranding`: the `_branding` row through EmailBrandingSchema, else null.
pub(super) async fn saved_branding(ctx: &Ctx<'_>) -> R<Value> {
    let row = query_opt_c(
        ctx,
        r#"select "design" from "email_template_design" where ("email_template_design"."store_id" = $1 and "email_template_design"."template" = '_branding')"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let Some(r) = row else { return Ok(Value::Null) };
    Ok(safe_parse(zprog!("in_notif_branding"), &r.get::<_, Value>(0)).map_err(back)?.unwrap_or(Value::Null))
}

/// `notifications.saveBranding`: the merchant's look for every email, then the overview.
pub async fn notifications_save_branding(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_notif_branding"), &i)?;
    let theme = theme_email_look(ctx).await?;
    let by = (!ctx.session.email.is_empty()).then(|| ctx.session.email.clone());
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "email_template_design" ("id", "store_id", "template", "design", "updated_by") values ({NEW_ID_SQL}, $1, '_branding', $2, $3) on conflict ("store_id", "template") do update set "design" = $2, "updated_by" = $3, "updated_at" = $4"#),
        &[&ctx.scope.member.store_id, &p, &by, &now()],
    )
    .await?;
    let out = V::obj().set("saved", saved_branding(ctx).await?).set("theme", theme).build();
    record_change(ctx, "notifications.saveBranding", &i, &out).await;
    Ok(out)
}

/// `notifications.resetBranding`: back to the theme's look (the row goes), then the overview.
pub async fn notifications_reset_branding(ctx: &Ctx<'_>, i: In) -> R<V> {
    let theme = theme_email_look(ctx).await?;
    exec_c(
        ctx,
        r#"delete from "email_template_design" where ("email_template_design"."store_id" = $1 and "email_template_design"."template" = '_branding')"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let out = V::obj().set("saved", Value::Null).set("theme", theme).build();
    record_change(ctx, "notifications.resetBranding", &i, &out).await;
    Ok(out)
}

// ---- Theme library card -----------------------------------------------------------------------

const THEME_PACK_IDS: [&str; 2] = ["zero-drift", "blocks"];
const NAME_MAX: usize = 50;
pub(super) const MAX_THEMES: i64 = 20;
const PREVIEW_TTL_SECONDS: i64 = 60 * 60;
const SECTIONS_LOOKED_AT: usize = 3;
const MAX_COVERS: usize = 6;

pub(super) fn lib_err(code: &'static str, status: u16, msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}

/// `[...new Set(list.filter(isPack))]`.
fn packs_of(list: &[Value]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for p in list.iter().filter_map(Value::as_str) {
        if THEME_PACK_IDS.contains(&p) && !out.iter().any(|x| x == p) {
            out.push(p.to_string());
        }
    }
    out
}

/// `parseOwnThemePacks`: a list in `settings.themePacks`, else null.
fn own_packs(raw: &Value) -> Option<Vec<String>> {
    raw.as_object().and_then(|o| o.get("themePacks")).and_then(Value::as_array).map(|l| packs_of(l))
}

/// `storeThemePacks` (`parseThemePacks(store.apps)`).
async fn store_packs(ctx: &Ctx<'_>) -> R<Vec<String>> {
    let row = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let apps = parse_or(zprog!("apps_settings"), &raw, &json!({})).map_err(back)?;
    let packs = apps.get("settings").and_then(|s| s.get("core")).and_then(Value::as_object).and_then(|o| o.get("themePacks")).and_then(Value::as_array);
    Ok(packs.map(|l| packs_of(l)).unwrap_or_default())
}

/// The template-cover IMAGE_URL test: http(s) or a root path, ending in an image extension.
fn is_image_url(s: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r#"(?i)^(?:https?://[^\s"'<>]+|/[^/\s"'<>][^\s"'<>]*)\.(avif|gif|jpe?g|png|webp)(\?[^\s"'<>]*)?$"#).expect("image url"));
    // JS `\s` and Rust's differ only on rare spaces; refuse those rather than guess.
    re.is_match(s) && !s.chars().any(|c| js_space(c) != c.is_whitespace())
}

fn image_url(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => is_image_url(s).then(|| s.clone()),
        Value::Object(o) => o.get("url").and_then(image_url),
        _ => None,
    }
}

/// A key JS orders before the others (a canonical array index).
fn index_like(k: &str) -> bool {
    !k.is_empty() && k.len() <= 10 && k.bytes().all(|b| b.is_ascii_digit()) && (k == "0" || !k.starts_with('0')) && k.parse::<u64>().is_ok_and(|n| n < 4_294_967_295)
}

fn collect(v: &Value, posters: &mut Vec<String>, images: &mut Vec<String>, depth: usize) -> R<()> {
    if depth > 12 {
        return Ok(());
    }
    match v {
        Value::Array(a) => {
            for x in a {
                collect(x, posters, images, depth + 1)?;
            }
        }
        Value::Object(o) => {
            if o.keys().any(|k| index_like(k)) {
                return Err(back("cover search: a numeric object key (JS walks those first)"));
            }
            for (k, child) in o {
                match image_url(child) {
                    Some(url) if k == "poster" => posters.push(url),
                    Some(url) => images.push(url),
                    None => collect(child, posters, images, depth + 1)?,
                }
            }
        }
        _ => {}
    }
    Ok(())
}

/// `templateCovers({ content: top })`.
fn template_covers(top: &Value) -> R<Vec<String>> {
    let Some(content) = top.as_array() else { return Ok(Vec::new()) };
    let mut out: Vec<String> = Vec::new();
    for section in content.iter().take(SECTIONS_LOOKED_AT) {
        if section.get("props").and_then(|p| p.get("_hidden")) == Some(&Value::Bool(true)) {
            continue;
        }
        let (mut posters, mut images) = (Vec::new(), Vec::new());
        collect(section, &mut posters, &mut images, 0)?;
        for url in posters.into_iter().chain(images) {
            if !out.contains(&url) {
                out.push(url);
            }
        }
        if out.len() >= MAX_COVERS {
            break;
        }
    }
    out.truncate(MAX_COVERS);
    Ok(out)
}

async fn covers_of(ctx: &Ctx<'_>, theme_id: &Uuid) -> R<Vec<String>> {
    let row = query_opt_c(
        ctx,
        r#"select jsonb_path_query_array("sections", '$.content[0 to 2]') from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."template" = 'home' and "theme_template"."suffix" = '')"#,
        &[theme_id],
    )
    .await?;
    match row {
        Some(r) => template_covers(&r.get::<_, Option<Value>>(0).unwrap_or(Value::Null)),
        None => Ok(Vec::new()),
    }
}

/// `signThemePreviewToken({ secret, storeId, themeId })`: `<exp>.<themeId>.<sig>`.
fn preview_token(secret: &str, store_id: &Uuid, theme_id: &Uuid) -> String {
    let exp = now().timestamp() + PREVIEW_TTL_SECONDS;
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(format!("theme-preview:{store_id}:{theme_id}:{exp}").as_bytes());
    let sig = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    format!("{exp}.{theme_id}.{sig}")
}

pub(super) const THEME_COLS: &str = r#""id", "name", "role", "preset", "settings", "thumbnail_url", "updated_by", "created_at", "updated_at", "published_at""#;

/// What the card shows beside the row (`libraryFacts`).
pub(super) struct Facts {
    pub(super) imported: bool,
    pub(super) has_draft: bool,
    pub(super) section_count: Option<i64>,
    pub(super) store_packs: Vec<String>,
    pub(super) covers: Vec<String>,
}

pub(super) async fn facts_of(ctx: &Ctx<'_>, theme_id: &Uuid) -> R<Facts> {
    let imported = query_opt_c(ctx, r#"select 1 from "theme_import" where "theme_import"."theme_id" = $1"#, &[theme_id]).await?.is_some();
    let has_draft = query_opt_c(ctx, r#"select 1 from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."draft" is not null) limit 1"#, &[theme_id]).await?.is_some();
    let n: i64 = query_one_c(ctx, r#"select count(*) from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."path" like 'sections/%.liquid')"#, &[theme_id]).await?.get(0);
    Ok(Facts { imported, has_draft, section_count: (n > 0).then_some(n), store_packs: store_packs(ctx).await?, covers: covers_of(ctx, theme_id).await? })
}

/// `present(storeId, toRecord(row), facts)`.
pub(super) fn card(row: &tokio_postgres::Row, f: &Facts, secret: &str, store_id: &Uuid) -> R<V> {
    card_with(row, f, secret, store_id, None)
}

/// `card` with the settings already read (`themes.get` adds the carried EMI embed).
pub(super) fn card_with(row: &tokio_postgres::Row, f: &Facts, secret: &str, store_id: &Uuid, settings: Option<Value>) -> R<V> {
    let id: Uuid = row.get(0);
    let raw: Value = row.get::<_, Option<Value>>(4).unwrap_or(Value::Null);
    let role: String = row.get(2);
    let own = own_packs(&raw);
    let strs = |l: &[String]| V::A(l.iter().map(|s| V::S(s.clone())).collect());
    let packs = own.clone().unwrap_or_else(|| f.store_packs.clone());
    let opt_s = |v: Option<String>| v.map(V::S).unwrap_or(V::Null);
    let opt_d = |v: Option<chrono::DateTime<chrono::Utc>>| v.map(V::Date).unwrap_or(V::Null);
    Ok(V::obj()
        .set("id", id.to_string())
        .set("name", row.get::<_, String>(1))
        .set("role", if role == "main" { "main" } else { "unpublished" })
        .set("preset", opt_s(row.get(3)))
        .set("settings", match settings {
            Some(s) => s,
            None => parse_theme(&raw)?,
        })
        .set("ownPacks", own.as_deref().map(strs).unwrap_or(V::Null))
        .set("thumbnailUrl", opt_s(row.get(5)))
        .set("updatedBy", opt_s(row.get(6)))
        .set("createdAt", V::Date(row.get(7)))
        .set("updatedAt", V::Date(row.get(8)))
        .set("publishedAt", opt_d(row.get(9)))
        .set("imported", f.imported)
        .set("hasDraft", f.has_draft)
        .set("sectionCount", f.section_count.map(V::I).unwrap_or(V::Null))
        .set("packs", strs(&packs))
        .set("cover", opt_s(f.covers.first().cloned()))
        .set("covers", strs(&f.covers))
        .set("previewToken", preview_token(secret, store_id, &id))
        .build())
}

/// `cleanName`: trimmed, runs of spaces as one, 1 to 50 characters (UTF-16 units).
pub(super) fn clean_name(name: &str) -> R<String> {
    let mut out = String::new();
    for word in name.split(js_space).filter(|w| !w.is_empty()) {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    let n = out.encode_utf16().count();
    if n == 0 || n > NAME_MAX {
        return Err(lib_err("BAD_REQUEST", 400, format!("Theme names are 1 to {NAME_MAX} characters")));
    }
    Ok(out)
}

/// `savedBy(context)`: the member's name, else their email.
pub(super) fn saved_by(ctx: &Ctx<'_>) -> String {
    let n = ctx.session.name.trim_matches(js_space);
    if n.is_empty() {
        ctx.session.email.clone()
    } else {
        n.to_string()
    }
}

/// `mustGet`: the row, or 404 `No theme <id>` with the id as sent.
pub(super) async fn theme_row(ctx: &Ctx<'_>, p: &Value, id: &Uuid) -> R<tokio_postgres::Row> {
    // rust-api-ok: THEME_COLS is a fixed column list
    let row = query_opt_c(ctx, &format!(r#"select {THEME_COLS} from "theme" where "theme"."id" = $1"#), &[id]).await?;
    row.ok_or_else(|| lib_err("NOT_FOUND", 404, format!("No theme {}", s_at(p, "id").unwrap_or_default())))
}

pub(super) fn secret_of<'a>(ctx: &'a Ctx<'_>) -> R<&'a str> {
    ctx.keys.current.as_deref().ok_or_else(|| back("no SETTINGS_SECRET (preview token)"))
}

/// `themes.rename` (`renameTheme`), answered with the library card.
pub async fn themes_rename(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_themes_rename"), &i)?;
    let id = uuid_at(&p, "id")?;
    let secret = secret_of(ctx)?;
    theme_row(ctx, &p, &id).await?;
    let name = clean_name(s_at(&p, "name").unwrap_or_default())?;
    // Everything the card reads is read (and could hand back) before the write.
    let facts = facts_of(ctx, &id).await?;
    let before = theme_row(ctx, &p, &id).await?;
    parse_theme(&before.get::<_, Option<Value>>(4).unwrap_or(Value::Null))?;
    let row = query_one_c(
        ctx,
        // rust-api-ok: THEME_COLS is a fixed column list
        &format!(r#"update "theme" set "name" = $1, "updated_at" = $2, "updated_by" = $3 where "theme"."id" = $4 returning {THEME_COLS}"#),
        &[&name, &now(), &saved_by(ctx), &id],
    )
    .await?;
    let out = card(&row, &facts, secret, &ctx.scope.member.store_id)?;
    record_change(ctx, "themes.rename", &i, &out).await;
    Ok(out)
}

/// JS `s.slice(0, n)` in UTF-16 units; None when it would cut a surrogate pair.
fn utf16_prefix(s: &str, n: usize) -> Option<String> {
    let mut units = 0;
    let mut out = String::new();
    for c in s.chars() {
        let w = c.len_utf16();
        if units + w > n {
            return if units < n { None } else { Some(out) };
        }
        units += w;
        out.push(c);
    }
    Some(out)
}

/// `themes.duplicate` (`duplicateTheme`): an unpublished copy with the source's templates and
/// its packs as its own list; answered with the library card.
pub async fn themes_duplicate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_themes_duplicate"), &i)?;
    let id = uuid_at(&p, "id")?;
    let secret = secret_of(ctx)?;
    let source = theme_row(ctx, &p, &id).await?;
    // rust-api-ok: one count of the store's themes (RLS), as assertThemeRoom
    let n: i64 = query_one_c(ctx, r#"select count(*) from "theme""#, &[]).await?.get(0);
    if n >= MAX_THEMES {
        return Err(lib_err("BAD_REQUEST", 400, format!("A store can keep up to {MAX_THEMES} themes")));
    }
    if query_opt_c(ctx, r#"select 1 from "theme_import" where "theme_import"."theme_id" = $1"#, &[&id]).await?.is_some() {
        return Err(back("duplicating an imported theme (its files are copied too)"));
    }
    let src_name: String = source.get(1);
    let cut = utf16_prefix(&format!("Copy of {src_name}"), NAME_MAX).ok_or_else(|| back("theme name cut inside a surrogate pair"))?;
    let name = clean_name(&cut)?;
    let raw: Value = source.get::<_, Option<Value>>(4).unwrap_or(Value::Null);
    let store_packs = store_packs(ctx).await?;
    let packs = own_packs(&raw).unwrap_or_else(|| store_packs.clone());
    let mut settings = parse_theme(&raw)?;
    let Some(obj) = settings.as_object_mut() else { return Err(back("parsed theme is not an object")) };
    obj.insert("themePacks".into(), Value::Array(packs.iter().map(|s| Value::String(s.clone())).collect()));
    parse_theme(&settings)?;
    // The copy's home page is the source's, so its covers are the source's.
    let covers = covers_of(ctx, &id).await?;
    let preset: Option<String> = source.get(3);
    let thumb: Option<String> = source.get(5);
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL and THEME_COLS are fixed fragments; values are parameters
        &format!(r#"insert into "theme" ("id", "store_id", "name", "role", "preset", "settings", "thumbnail_url", "updated_by") values ({NEW_ID_SQL}, $1, $2, 'unpublished', $3, $4, $5, $6) returning {THEME_COLS}"#),
        &[&ctx.scope.member.store_id, &name, &preset, &settings, &thumb, &saved_by(ctx)],
    )
    .await?;
    let new_id: Uuid = row.get(0);
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "theme_template" ("id", "store_id", "theme_id", "template", "suffix", "sections") select {NEW_ID_SQL}, $1, $2, "template", "suffix", "sections" from "theme_template" where "theme_template"."theme_id" = $3 on conflict do nothing"#),
        &[&ctx.scope.member.store_id, &new_id, &id],
    )
    .await?;
    let facts = Facts { imported: false, has_draft: false, section_count: None, store_packs, covers };
    let out = card(&row, &facts, secret, &ctx.scope.member.store_id)?;
    record_change(ctx, "themes.duplicate", &i, &out).await;
    Ok(out)
}
