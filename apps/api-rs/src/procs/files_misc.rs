//! Downloads outside the GST app (unswept): `themes.download` (core theme-file/export.ts
//! `exportThemeFile`: the theme, its templates, its own files and drafts as one zip) and
//! `storeData.downloadExport` (core store-data/service.ts `readStoreExport`: the finished store
//! export read back from the store's bucket, one platform audit row).
//!
//! Hands back: a stored file body that is not plain base64 (Node's `Buffer.from` reads more), the
//! local storage folder, a number JS would print with an exponent.
use super::files_out::{pretty, zip, Entry};
use super::writes::NEW_ID_SQL;
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use base64::Engine;
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn not_found(msg: &str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

/// `ASSET_LINK`: `/theme-assets/<theme id>/<file>`; `\s` spelled out as JS reads it.
const ASSET_LINK: &str = r#"(?i)/theme-assets/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/([^"\\?#)\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+)"#;
const THIS_THEME_ASSETS: &str = "/theme-assets/this-theme/";
const HANDLES_LISTED: usize = 200;

/// `themes.download` (behind `heavy('export')`): the zip is made before the budget hit, so a
/// hand-back never costs it twice.
pub(super) async fn theme_download(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let raw_id = i.uuid("id")?;
    let tid = super::kit::id(&raw_id)?;
    let row = query_opt_c(ctx, r#"select "name", "settings" from "theme" where "theme"."id" = $1"#, &[&tid]).await?;
    let Some(row) = row else {
        super::heavy::heavy(ctx, "export").await?;
        return Err(not_found("Theme not found"));
    };
    let name: String = row.get(0);
    let raw_settings: Value = row.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
    // getTheme: parseTheme + carryEmi; ownPacks from the raw settings.
    let parsed = super::kit_batch6::parse_theme(&raw_settings)?;
    let mut settings = super::kit_batch6::carry_emi(ctx, &tid, parsed).await?;
    let own = raw_settings.as_object().and_then(|o| o.get("themePacks")).and_then(Value::as_array).map(|l| super::kit_batch6::packs_of(l));
    // themePacksOf: the theme's own list, else the store-level one.
    let packs = match own {
        Some(p) => p,
        None => {
            let apps = super::kit_batch6::apps_settings(ctx).await?;
            let list = apps.get("settings").and_then(|s| s.get("core")).and_then(Value::as_object).and_then(|o| o.get("themePacks")).and_then(Value::as_array);
            list.map(|l| super::kit_batch6::packs_of(l)).unwrap_or_default()
        }
    };
    let packs: Vec<Value> = packs.into_iter().filter_map(|p| match p {
        V::S(s) => Some(Value::String(s)),
        _ => None,
    }).collect();
    match settings.as_object_mut() {
        Some(o) => {
            o.insert("themePacks".into(), Value::Array(packs));
        }
        None => return Err(back("theme settings that are not an object")),
    }
    let templates = query_c(
        ctx,
        r#"select "template", "suffix", "sections", "draft" from "theme_template" where "theme_template"."theme_id" = $1 order by "theme_template"."template", "theme_template"."suffix""#,
        &[&tid],
    )
    .await?;
    let files = query_c(ctx, r#"select "path", "body", "draft_body", "encoding" from "theme_file" where "theme_file"."theme_id" = $1 order by "theme_file"."path""#, &[&tid]).await?;
    let record = query_opt_c(ctx, r#"select "file_name", "theme_info", "settings", "report" from "theme_import" where "theme_import"."theme_id" = $1 limit 1"#, &[&tid]).await?;

    let own_paths: std::collections::HashSet<String> = files.iter().map(|f| f.get::<_, String>(0)).collect();
    let link = regex::Regex::new(ASSET_LINK).expect("asset link");
    let tid_lower = raw_id.to_lowercase();
    let json_bytes = |v: &Value| -> R<Vec<u8>> {
        let text = pretty(v)?;
        let out = link.replace_all(&text, |c: &regex::Captures| {
            let (id, file) = (&c[1], &c[2]);
            if id.to_lowercase() == tid_lower || own_paths.contains(&format!("assets/{file}")) {
                format!("{THIS_THEME_ASSETS}{file}")
            } else {
                c[0].to_string()
            }
        });
        Ok(out.into_owned().into_bytes())
    };

    // assignmentsOf: per kind, the handles using each of the theme's alternates.
    let mut assignments: Vec<Value> = vec![];
    for kind in ["product", "collection", "page", "blog", "article"] {
        let wanted: Vec<String> = templates.iter().filter(|t| t.get::<_, String>(0) == kind).map(|t| t.get::<_, String>(1)).filter(|s| !s.is_empty()).collect();
        if wanted.is_empty() {
            continue;
        }
        let rows = query_c(
            ctx,
            // rust-api-ok: the table name is one of five fixed names
            &format!(r#"select "handle", "template_suffix" from "{kind}" where "{kind}"."template_suffix" is not null order by "{kind}"."handle""#),
            &[],
        )
        .await?;
        for suffix in wanted {
            let handles: Vec<Value> = rows.iter().filter(|r| r.get::<_, Option<String>>(1).as_deref() == Some(suffix.as_str())).take(HANDLES_LISTED).map(|r| Value::String(r.get(0))).collect();
            if !handles.is_empty() {
                assignments.push(json!({ "kind": kind, "suffix": suffix, "handles": handles }));
            }
        }
    }
    let drafts = files.iter().filter(|f| f.get::<_, Option<String>>(2).is_some()).count();
    let manifest = json!({
        "format": "koomerce-theme",
        "version": 1,
        "name": name,
        "exportedAt": Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
        "counts": { "templates": templates.len(), "files": files.len(), "drafts": drafts },
        "assignments": assignments,
    });
    let mut entries = vec![Entry { name: "koomerce-theme.json".into(), bytes: json_bytes(&manifest)?, deflate: true }, Entry { name: "settings.json".into(), bytes: json_bytes(&settings)?, deflate: true }];
    for t in &templates {
        let (template, suffix): (String, String) = (t.get(0), t.get(1));
        let mut body = Map::new();
        body.insert("sections".into(), t.get::<_, Option<Value>>(2).unwrap_or(Value::Null));
        if let Some(d) = t.get::<_, Option<Value>>(3) {
            body.insert("draft".into(), d);
        }
        let file = if suffix.is_empty() { template } else { format!("{template}.{suffix}") };
        entries.push(Entry { name: format!("templates/{file}.json"), bytes: json_bytes(&Value::Object(body))?, deflate: true });
    }
    for f in &files {
        let (path, body, enc): (String, String, String) = (f.get(0), f.get(1), f.get(3));
        let bytes = if enc == "base64" {
            base64::engine::general_purpose::STANDARD
                .decode(body.as_bytes())
                .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(body.as_bytes()))
                .map_err(|_| back("a theme file body that is not plain base64 (Buffer.from reads more)"))?
        } else {
            body.into_bytes()
        };
        entries.push(Entry { name: format!("files/{path}"), bytes, deflate: true });
    }
    for f in &files {
        if let Some(d) = f.get::<_, Option<String>>(2) {
            entries.push(Entry { name: format!("drafts/{}", f.get::<_, String>(0)), bytes: d.into_bytes(), deflate: true });
        }
    }
    if let Some(r) = record {
        let info = r.get::<_, Option<Value>>(1).unwrap_or_else(|| json!({}));
        let values = r.get::<_, Option<Value>>(2).unwrap_or_else(|| json!({}));
        let doc = json!({ "fileName": r.get::<_, Option<String>>(0), "themeInfo": info, "settings": values, "report": r.get::<_, Option<Value>>(3) });
        entries.push(Entry { name: "import.json".into(), bytes: json_bytes(&doc)?, deflate: true });
    }
    let bytes = zip(&entries)?;
    let slug = {
        let lower = name.to_lowercase();
        let dashed = regex::Regex::new(r"[^a-z0-9]+").expect("re").replace_all(&lower, "-").to_string();
        let s = dashed.strip_prefix('-').unwrap_or(&dashed);
        s.strip_suffix('-').unwrap_or(s).to_string()
    };
    super::heavy::heavy(ctx, "export").await?;
    Ok(V::file(format!("{}-theme.zip", if slug.is_empty() { "theme" } else { &slug }), "application/zip", bytes))
}

/// `storeData.downloadExport`: the finished export's zip from the bucket, with a
/// `store.export_downloaded` platform audit row.
pub(super) async fn download_export(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = super::kit::id(&i.uuid("id")?)?;
    let provider = super::storage::provider_for(ctx).await?;
    let gone = "This download is no longer available. Make a new one.";
    let row = query_opt_c(ctx, r#"select "id"::text, "status", "key", "expires_at", "finished_at", "created_at" from "store_export" where "store_export"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else { return Err(not_found(gone)) };
    let (export_id, status, key): (String, String, Option<String>) = (row.get(0), row.get(1), row.get(2));
    let expires: Option<DateTime<Utc>> = row.get(3);
    let now = Utc::now();
    let key = match key.filter(|k| !k.is_empty()) {
        Some(k) if status == "ready" && expires.is_none_or(|e| e.timestamp_millis() > now.timestamp_millis()) => k,
        _ => return Err(not_found(gone)),
    };
    let Some(bytes) = provider.get(&key).await? else { return Err(not_found(gone)) };
    let label = query_opt_c(ctx, r#"select "slug", "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let (slug, store_name): (Option<String>, Option<String>) = match label {
        Some(r) => (r.get(0), r.get(1)),
        None => (None, None),
    };
    let (user, email) = (ctx.session.user_id.clone(), ctx.session.email.clone());
    let detail = json!({ "exportId": export_id });
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
            r#"insert into "platform_audit_event" ("id", "subject_store_id", "subject_store_slug", "subject_store_name", "actor_user_id", "actor_email", "action", "detail") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, 'store.export_downloaded', $6)"#
        ),
        &[&ctx.scope.member.store_id, &slug, &store_name, &user, &email, &detail],
    )
    .await?;
    let finished: Option<DateTime<Utc>> = row.get(4);
    let created: DateTime<Utc> = row.get(5);
    let day = finished.unwrap_or(created).format("%Y-%m-%d").to_string();
    Ok(V::file(format!("{}-data-{day}.zip", slug.unwrap_or_else(|| "store".into())), "application/zip", bytes))
}
