//! Content writes, round 9: `notifications.saveDesign` (its refines now in zparse) with
//! `parseEmailDesign` (notifications design/parse.ts), the send-time reading of a stored design
//! the answer is drawn through; file uploads, confirm and delete and the theme picture upload on
//! the store's storage (storage.rs, against tools/fake_s3.ts in the sweep); `themes.webPerformance`;
//! `automations.runNow`.
use super::kit_writes_a::{back, now, parse_in, s_at, uuid_at};
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{bull_writer, storage};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use uuid::Uuid;

const L_BLOCKS: usize = 60;
const L_TEXT: usize = 2000;
const L_LABEL: usize = 120;
const L_SUBJECT: usize = 200;
const L_URL: usize = 2000;
const L_ID: usize = 40;
const L_BYTES: usize = 64_000;

/// `str(v, max)`: control characters (not tab or newline) dropped, then the first `max` UTF-16
/// units. A cut through a surrogate pair (JS keeps half of it) hands back.
fn js_str(v: &Value, max: usize) -> R<Option<String>> {
    let Value::String(s) = v else { return Ok(None) };
    let clean: String = s.chars().filter(|c| !matches!(*c as u32, 0..=8 | 0x0b | 0x0c | 0x0e..=0x1f | 0x7f)).collect();
    let units: Vec<u16> = clean.encode_utf16().collect();
    if units.len() <= max {
        return Ok(Some(clean));
    }
    String::from_utf16(&units[..max]).map(Some).map_err(|_| back("design text cut inside a character"))
}

/// JS `\s` / `trim()`: Unicode white space (not U+0085) plus U+FEFF.
fn js_ws(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

fn safe_image(src: &str) -> bool {
    regex::Regex::new(r#"(?i)^https://[^\s\x{feff}"'<>]+$"#).expect("re").is_match(src) || regex::Regex::new(r#"(?i)^/[a-z0-9][^\s\x{feff}"'<>]*$"#).expect("re").is_match(src)
}

fn safe_link(url: &str) -> bool {
    let var = regex::Regex::new(r"\{\{[\s\x{feff}]*([a-z_]+)[\s\x{feff}]*\}\}").expect("re");
    let filled = var.replace_all(url.trim_matches(js_ws), |c: &regex::Captures| if c[1].ends_with("_url") { "https://example.com".to_string() } else { "x".to_string() });
    regex::Regex::new(r#"(?i)^(https?://[^\s\x{feff}"'<>]+|mailto:[^\s\x{feff}"'<>]+)$"#).expect("re").is_match(&filled)
}

fn slot_key(s: &str) -> bool {
    regex::Regex::new(r"^[a-z]{2,20}#\d{1,2}$").expect("re").is_match(s)
}

/// `parseBlock`: one stored block as the sender reads it; None drops it.
fn parse_block(b: &Value) -> R<Option<Map<String, Value>>> {
    let Value::Object(b) = b else { return Ok(None) };
    let null = Value::Null;
    let at = |k: &str| b.get(k).unwrap_or(&null);
    let Some(id) = js_str(at("id"), L_ID)?.filter(|s| !s.is_empty()) else { return Ok(None) };
    let text = |k: &str, max: usize| -> R<String> { Ok(js_str(at(k), max)?.unwrap_or_default()) };
    let mut o = Map::new();
    o.insert("id".into(), json!(id));
    let put = |o: &mut Map<String, Value>, k: &str, v: Value| {
        o.insert(k.to_string(), v);
    };
    match at("type").as_str() {
        Some("intro") => {
            put(&mut o, "type", json!("intro"));
            for (k, max) in [("eyebrow", L_LABEL), ("heading", L_LABEL), ("lead", L_TEXT)] {
                if let Some(v) = js_str(at(k), max)? {
                    put(&mut o, k, json!(v));
                }
            }
        }
        Some("slot") => {
            let Some(slot) = js_str(at("slot"), 30)?.filter(|s| !s.is_empty() && slot_key(s)) else { return Ok(None) };
            put(&mut o, "type", json!("slot"));
            put(&mut o, "slot", json!(slot));
        }
        Some("logo") => {
            put(&mut o, "type", json!("logo"));
            put(&mut o, "menu", json!(at("menu") != &Value::Bool(false)));
        }
        Some("heading") => {
            put(&mut o, "type", json!("heading"));
            put(&mut o, "text", json!(text("text", L_LABEL)?));
            put(&mut o, "size", json!(if at("size").as_str() == Some("small") { "small" } else { "large" }));
        }
        Some("text") => {
            put(&mut o, "type", json!("text"));
            put(&mut o, "text", json!(text("text", L_TEXT)?));
            put(&mut o, "align", json!(if at("align").as_str() == Some("left") { "left" } else { "center" }));
            put(&mut o, "muted", json!(at("muted") == &Value::Bool(true)));
        }
        Some("image") => {
            let src = text("src", L_URL)?;
            if !safe_image(&src) {
                return Ok(None);
            }
            let href = js_str(at("href"), L_URL)?.filter(|h| !h.is_empty() && safe_link(h));
            let width = at("width").as_f64().filter(|w| w.is_finite()).unwrap_or(100.0);
            // Math.round: halves go up.
            let w = (width + 0.5).floor().clamp(20.0, 100.0);
            put(&mut o, "type", json!("image"));
            put(&mut o, "src", json!(src));
            put(&mut o, "alt", json!(text("alt", L_LABEL)?));
            if let Some(h) = href {
                put(&mut o, "href", json!(h));
            }
            put(&mut o, "width", json!(w as i64));
        }
        Some("button") => {
            let url = text("url", L_URL)?;
            let label = text("label", L_LABEL)?;
            if label.is_empty() || !safe_link(&url) {
                return Ok(None);
            }
            put(&mut o, "type", json!("button"));
            put(&mut o, "label", json!(label));
            put(&mut o, "url", json!(url));
        }
        Some("divider") => {
            put(&mut o, "type", json!("divider"));
            put(&mut o, "label", json!(text("label", L_LABEL)?));
        }
        Some("spacer") => {
            let size = match at("size").as_str() {
                Some(s @ ("small" | "large")) => s,
                _ => "medium",
            };
            put(&mut o, "type", json!("spacer"));
            put(&mut o, "size", json!(size));
        }
        Some(t @ ("social" | "help")) => put(&mut o, "type", json!(t)),
        Some("footer") => {
            put(&mut o, "type", json!("footer"));
            put(&mut o, "social", json!(at("social") != &Value::Bool(false)));
        }
        _ => return Ok(None),
    }
    Ok(Some(o))
}

fn has_fraction(v: &Value) -> bool {
    match v {
        Value::Number(n) => n.as_i64().is_none() && n.as_u64().is_none(),
        Value::Array(a) => a.iter().any(has_fraction),
        Value::Object(o) => o.values().any(has_fraction),
        _ => false,
    }
}

/// `parseEmailDesign(raw)`: null for anything that is not a design.
pub(super) fn parse_email_design(raw: &Value) -> R<Value> {
    let Value::Object(r) = raw else { return Ok(Value::Null) };
    if r.get("version") != Some(&json!(1)) {
        return Ok(Value::Null);
    }
    let Some(Value::Array(list)) = r.get("blocks") else { return Ok(Value::Null) };
    let text = serde_json::to_string(raw).map_err(|_| back("design json"))?;
    // Rust's `\s` counts U+0085 as space, JS's does not: such a design is TS's to read.
    if text.contains('\u{85}') {
        return Err(back("design text with U+0085"));
    }
    let len = text.encode_utf16().count();
    if has_fraction(raw) && (L_BYTES - 1000..=L_BYTES + 1000).contains(&len) {
        return Err(back("stored design near the size limit with fractional numbers"));
    }
    if len > L_BYTES {
        return Ok(Value::Null);
    }
    let mut ids: Vec<String> = vec![];
    let mut blocks: Vec<Map<String, Value>> = vec![];
    for b in list.iter().take(L_BLOCKS) {
        let Some(block) = parse_block(b)? else { continue };
        let id = block["id"].as_str().unwrap_or_default().to_string();
        if ids.contains(&id) {
            continue;
        }
        ids.push(id);
        blocks.push(block);
    }
    let first_intro = blocks.iter().position(|b| b["type"] == "intro");
    let cleaned: Vec<Value> = blocks.into_iter().enumerate().filter(|(i, b)| b["type"] != "intro" || Some(*i) == first_intro).map(|(_, b)| Value::Object(b)).collect();
    let removed: Vec<Value> = match r.get("removed") {
        Some(Value::Array(a)) => a.iter().filter(|k| k.as_str().is_some_and(slot_key)).take(L_BLOCKS).cloned().collect(),
        _ => vec![],
    };
    let mut out = Map::new();
    out.insert("version".into(), json!(1));
    let subject = match r.get("subject") {
        Some(v) => js_str(v, L_SUBJECT)?.map(|s| s.trim_matches(js_ws).to_string()).filter(|s| !s.is_empty()),
        None => None,
    };
    if let Some(s) = subject {
        out.insert("subject".into(), json!(s));
    }
    out.insert("blocks".into(), Value::Array(cleaned));
    out.insert("removed".into(), Value::Array(removed));
    Ok(Value::Object(out))
}

/// `notifications.saveDesign` (`saveTemplateDesign` + `templateDesignOverview`): the design is
/// stored (one row per store and email), then the overview drawn from what was stored.
pub async fn notifications_save_design(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c9_save_design"), &i)?;
    let id = s_at(&p, "id").unwrap_or_default().to_string();
    let Some(entry) = konst!("email_designs").get(&id) else {
        return Err(back("not a designable email (zod answers)"));
    };
    let design = p.get("design").cloned().unwrap_or(Value::Null);
    let by: Option<String> = Some(ctx.session.email.clone());
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
            r#"insert into "email_template_design" ("id", "store_id", "template", "design", "updated_by") values ({NEW_ID_SQL}, $1, $2, $3, $4)
               on conflict ("store_id", "template") do update set "design" = $3, "updated_by" = $4, "updated_at" = date_trunc('milliseconds', clock_timestamp())"#
        ),
        &[&ctx.scope.member.store_id, &id, &design, &by],
    )
    .await?;
    let stored = query_opt_c(
        ctx,
        r#"select "design" from "email_template_design" where ("email_template_design"."store_id" = $1 and "email_template_design"."template" = $2)"#,
        &[&ctx.scope.member.store_id, &id],
    )
    .await?;
    let saved = match stored {
        Some(r) => parse_email_design(&r.get::<_, Value>(0))?,
        None => Value::Null,
    };
    let out = V::obj()
        .set("design", V::J(saved))
        .set("defaultDesign", V::J(entry["defaultDesign"].clone()))
        .set("slots", V::J(entry["slots"].clone()))
        .set("variables", V::J(entry["variables"].clone()))
        .build();
    record_change(ctx, "notifications.saveDesign", &i, &out).await;
    Ok(out)
}

// ---- Files: upload, confirm, delete (storage.rs) ---------------------------------------------

/// `CommerceError` thrown by core where the media router does not map it: TS answers 500.
fn core_500(why: &str) -> Out {
    back(format!("{why} (TS answers 500)"))
}

/// `safeFilename`: the name without a last `.ext` (ASCII letters and digits), NFKD, only
/// `[\w\s-]` kept, trimmed, runs of `[\s_]` as one dash, lower case, at most 60, else `file`.
pub(super) fn safe_filename(name: &str) -> R<String> {
    use unicode_normalization::UnicodeNormalization;
    // `/\.[a-z0-9]+$/i` without the `u` flag: ASCII only (no Kelvin sign or long s).
    let base = regex::Regex::new(r"\.[A-Za-z0-9]+$").expect("re").replace(name, "").to_string();
    let ws = super::ai_client::is_js_ws;
    let kept: String = base.nfkd().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || ws(*c)).collect();
    let mut slug = String::new();
    let mut run = false;
    for c in kept.trim_matches(ws).chars() {
        if ws(c) || c == '_' {
            if !run {
                slug.push('-');
            }
            run = true;
        } else {
            slug.push(c.to_ascii_lowercase());
            run = false;
        }
    }
    let slug: String = slug.chars().take(60).collect();
    Ok(if slug.is_empty() { "file".to_string() } else { slug })
}

/// `uploadedName`: the name Files shows (last path part, extension off, at most 120).
fn uploaded_name(filename: &str) -> Option<String> {
    let last = filename.rsplit(['\\', '/']).next().unwrap_or("");
    let base = regex::Regex::new(r"(?i)\.[a-z0-9]{1,5}$").expect("re").replace(last, "").to_string();
    let base = base.trim_matches(js_ws);
    if base.is_empty() {
        return None;
    }
    let units: Vec<u16> = base.encode_utf16().take(120).collect();
    Some(String::from_utf16_lossy(&units))
}

const ALLOWED_TYPES: [(&str, &str); 6] = [("image/jpeg", "jpg"), ("image/png", "png"), ("image/webp", "webp"), ("image/gif", "gif"), ("image/avif", "avif"), ("video/mp4", "mp4")];

/// `maxUploadBytesFor`: 10 MB for images, 100 MB for anything else.
fn max_upload(content_type: &str) -> i64 {
    if content_type.to_lowercase().starts_with("image/") { 10 * 1024 * 1024 } else { 100 * 1024 * 1024 }
}

fn bad_request(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// `media.presign` (`createUploadIntent`, after the plan's storage room on the platform bucket):
/// a pending media row and a signed PUT for the browser.
pub async fn media_presign(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c9_media_presign"), &i)?;
    let filename = s_at(&p, "filename").unwrap_or_default().to_string();
    let content_type = s_at(&p, "contentType").unwrap_or_default().to_string();
    let size = p["size"].as_i64().ok_or_else(|| back("size beyond i64"))?;
    let provider = storage::provider_for(ctx).await?;
    let (settings, _) = storage::settings(ctx).await?;
    if storage::on_platform(&settings) {
        let sid = ctx.scope.member.store_id;
        super::store_plan_row::ensure(ctx).await?;
        let plan = query_opt_c(ctx, r#"select "plan", "unlimited" from "store_plan" where "store_plan"."store_id" = $1"#, &[&sid]).await?.ok_or_else(|| back("store_plan missing after ensureStorePlan (TS throws)"))?;
        let (plan, unlimited): (String, bool) = (plan.get(0), plan.get(1));
        let gb: i64 = match plan.as_str() {
            "starter" => 5,
            "growth" => 10,
            "pro" => 50,
            "scale" => 100,
            _ => return Err(back(format!("unknown plan {plan}"))),
        };
        let used: i64 = query_one_c(ctx, r#"select coalesce(sum("media"."size"), 0)::bigint from "media" where "media"."store_id" = $1"#, &[&sid]).await?.get(0);
        let limit = (!unlimited).then_some(gb * 1024 * 1024 * 1024);
        if let Some(l) = limit {
            if used + size > l {
                let data = json!({ "reason": "storage_limit", "plan": plan, "usedBytes": used, "limitBytes": l });
                return Err(Out::Err(RpcError::new("FORBIDDEN", 403, format!("Your plan includes {gb} GB of file storage, and it is full.")).with_data(data)));
            }
        }
    }
    let Some((_, ext)) = ALLOWED_TYPES.iter().find(|(t, _)| *t == content_type.to_lowercase()) else {
        return Err(bad_request(format!("{content_type} is not an image or mp4 video")));
    };
    let limit = max_upload(&content_type);
    if size > limit {
        return Err(bad_request(format!("files must be under {} MB", limit / 1024 / 1024)));
    }
    // rust-api-ok: NEW_ID_SQL is a fixed fragment (a v7 id like TS's newId)
    let id: Uuid = query_one_c(ctx, &format!("select {NEW_ID_SQL}"), &[]).await?.get(0);
    let key = format!("stores/{}/media/{id}-{}.{ext}", ctx.scope.member.store_id, safe_filename(&filename)?);
    let upload = provider.presign_put(&key, &content_type, size, chrono::Utc::now());
    let url = provider.public_url(&key);
    let width = p.get("width").and_then(Value::as_i64).map(|w| w as i32);
    let height = p.get("height").and_then(Value::as_i64).map(|h| h as i32);
    if p.get("width").and_then(Value::as_i64).is_some_and(|w| w > i32::MAX as i64) || p.get("height").and_then(Value::as_i64).is_some_and(|h| h > i32::MAX as i64) {
        return Err(back("width or height past int4 (TS's insert fails)"));
    }
    exec_c(
        ctx,
        r#"insert into "media" ("id", "store_id", "url", "key", "provider", "content_type", "size", "name", "width", "height", "status") values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending')"#,
        &[&id, &ctx.scope.member.store_id, &url, &key, &provider.id(), &content_type, &(size as i32), &uploaded_name(&filename), &width, &height],
    )
    .await?;
    let out = V::obj()
        .set("mediaId", id.to_string())
        .set("url", url)
        .set("upload", V::obj().set("url", upload.url).set("method", "PUT").set("headers", V::obj().set("content-type", upload.content_type).build()).set("expiresIn", upload.expires_in).build())
        .build();
    // `media.presign` is in TS's NOT_A_CHANGE list: no activity row.
    Ok(out)
}

/// `media.confirm` (`confirmUpload`): the object's real size from a HEAD, then `processing`
/// (images, for the upload pipeline) or `ready`; the pipeline / video copy jobs are queued after
/// commit like TS's `context.afterCommit`.
pub async fn media_confirm(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c9_media_confirm"), &i)?;
    let id = uuid_at(&p, "id")?;
    let provider = storage::provider_for(ctx).await?;
    let found = query_opt_c(ctx, r#"select "key", "content_type", "id"::text from "media" where "media"."id" = $1"#, &[&id]).await?;
    let Some(found) = found else { return Err(core_500("media.confirm: no such file")) };
    let key: Option<String> = found.get(0);
    let content_type: String = found.get::<_, Option<String>>(1).unwrap_or_default();
    let mut real_size: Option<i64> = None;
    if let Some(key) = key.filter(|k| !k.is_empty()) {
        let head = provider.head(&key).await?;
        let limit = max_upload(&content_type);
        let Some((size, stored)) = head else { return Err(bad_request("upload did not complete: the object is missing")) };
        let stored = stored.map(|t| t.split(';').next().unwrap_or("").trim().to_lowercase()).filter(|t| !t.is_empty());
        if stored.is_some_and(|t| t != content_type.to_lowercase()) {
            provider.delete(&key).await?;
            return Err(bad_request("the uploaded file type does not match the file that was announced"));
        }
        if size > limit {
            provider.delete(&key).await?;
            return Err(bad_request(format!("files must be under {} MB", limit / 1024 / 1024)));
        }
        real_size = Some(size);
    }
    let image = content_type.to_lowercase().starts_with("image/");
    let width = p.get("width").and_then(Value::as_i64).filter(|w| *w != 0);
    let height = p.get("height").and_then(Value::as_i64).filter(|h| *h != 0);
    if width.is_some_and(|w| w > i32::MAX as i64) || height.is_some_and(|h| h > i32::MAX as i64) {
        return Err(back("width or height past int4 (TS's update fails)"));
    }
    let (width, height) = (width.map(|w| w as i32), height.map(|h| h as i32));
    let cols = returning_list(ctx, "media").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: the media columns are a fixed list; values are parameters
        &format!(
            // rust-api-ok: the media columns are a fixed list; values are parameters
            r#"update "media" set "status" = $2, "size" = coalesce($3, "media"."size"), "width" = coalesce($4, "media"."width"), "height" = coalesce($5, "media"."height") where "media"."id" = $1 returning {cols}"#
        ),
        &[&id, &if image { "processing" } else { "ready" }, &real_size.map(|n| n as i32), &width, &height],
    )
    .await?;
    let Some(row) = row else { return Err(core_500("media.confirm: no such file")) };
    let out = row_v(&row);
    let sid = ctx.scope.member.store_id.to_string();
    let data = json!({ "storeId": sid, "mediaId": id.to_string() }).to_string();
    if image {
        // `addMediaProcessJob`: job id = the media id, 5 tries, exponential from 5 s.
        bull_writer::after_commit(bull_writer::OwnedJob {
            queue: "{media}-process",
            name: "process",
            data_json: data.clone(),
            job_id: id.to_string(),
            delay: 0,
            opts: vec![("attempts", bull_writer::P::n(5)), ("jobId", bull_writer::P::s(id.to_string())), ("backoff", bull_writer::P::Map(vec![("type".into(), bull_writer::P::s("exponential")), ("delay".into(), bull_writer::P::n(5000))]))],
        });
    }
    if regex::Regex::new(r"(?i)^video/(mp4|quicktime|webm|x-m4v)$").expect("re").is_match(&content_type) {
        // `enqueueCompactVideo`: `<id>-video`, 2 tries a minute apart.
        let job_id = format!("{id}-video");
        bull_writer::after_commit(bull_writer::OwnedJob {
            queue: "{media}-video",
            name: "video",
            data_json: data,
            job_id: job_id.clone(),
            delay: 0,
            opts: vec![("attempts", bull_writer::P::n(2)), ("jobId", bull_writer::P::s(job_id)), ("backoff", bull_writer::P::Map(vec![("type".into(), bull_writer::P::s("fixed")), ("delay".into(), bull_writer::P::n(60000))]))],
        });
    }
    record_change(ctx, "media.confirm", &i, &out).await;
    Ok(out)
}

/// `media.delete` (`deleteMedia`): off every gallery and variant (variants fall back to their
/// next picture), the row, then the object and a video's smaller copy. A failing bucket delete
/// hands back with the rows rolled back (deleting a key twice is harmless when TS repeats it).
pub async fn media_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c9_media_delete"), &i)?;
    let id = uuid_at(&p, "id")?;
    let provider = storage::provider_for(ctx).await?;
    let found = query_opt_c(ctx, r#"select "key", "compact_key", "provider" from "media" where "media"."id" = $1"#, &[&id]).await?;
    let Some(found) = found else { return Err(core_500("media.delete: no such file")) };
    let (key, compact, owner): (Option<String>, Option<String>, Option<String>) = (found.get(0), found.get(1), found.get(2));
    let ours = owner.as_deref() == Some(provider.id());
    if ours && matches!(provider, storage::Provider::Local { .. }) && (key.as_deref().is_some_and(|k| !k.is_empty()) || compact.as_deref().is_some_and(|k| !k.is_empty())) {
        return Err(back("local storage delete (TS removes from its own folder)"));
    }
    exec_c(ctx, r#"delete from "product_media" where "product_media"."media_id" = $1"#, &[&id]).await?;
    let variants: Vec<Uuid> = query_c(ctx, r#"select "variant_id" from "variant_media" where "variant_media"."media_id" = $1 union select "id" from "variant" where "variant"."media_id" = $1"#, &[&id]).await?.iter().map(|r| r.get(0)).collect();
    exec_c(ctx, r#"delete from "variant_media" where "variant_media"."media_id" = $1"#, &[&id]).await?;
    exec_c(ctx, r#"update "variant" set "media_id" = null where "variant"."media_id" = $1"#, &[&id]).await?;
    if !variants.is_empty() {
        exec_c(
            ctx,
            r#"update "variant" set "media_id" = (select "variant_media"."media_id" from "variant_media" where "variant_media"."variant_id" = "variant"."id" order by "variant_media"."position" limit 1) where "variant"."id" = any($1)"#,
            &[&variants],
        )
        .await?;
    }
    exec_c(ctx, r#"delete from "media" where "media"."id" = $1"#, &[&id]).await?;
    if ours {
        if let Some(k) = key.filter(|k| !k.is_empty()) {
            provider.delete(&k).await?;
        }
        if let Some(k) = compact.filter(|k| !k.is_empty()) {
            provider.delete(&k).await?;
        }
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "media.delete", &i, &out).await;
    Ok(out)
}

/// `themes.thumbnail` with a picture (`decodeThumbnail` + `uploadThemeThumbnail`): the WebP is
/// written to the store's storage and the theme points at it, versioned by now.
pub(super) async fn theme_thumbnail_upload(ctx: &Ctx<'_>, theme: &Uuid, data_url: &str) -> R<String> {
    let re = regex::Regex::new(r"^data:image/webp;base64,([A-Za-z0-9+/]+={0,2})$").expect("re");
    let invalid = || bad_request("The thumbnail must be a WebP image.");
    let Some(m) = re.captures(data_url) else { return Err(invalid()) };
    let b64 = m[1].to_string();
    // Node's Buffer.from(…, 'base64') is lenient about length and padding; only the strict shape
    // is decoded here.
    let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &b64).map_err(|_| back("base64 Node would read leniently"))?;
    if bytes.len() > 256 * 1024 {
        return Err(bad_request("The thumbnail is over 256 KB."));
    }
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return Err(invalid());
    }
    store_thumbnail(ctx, theme, bytes).await
}

async fn store_thumbnail(ctx: &Ctx<'_>, theme: &Uuid, bytes: Vec<u8>) -> R<String> {
    let found = query_opt_c(ctx, r#"select 1 from "theme" where "theme"."id" = $1"#, &[theme]).await?;
    if found.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Theme not found")));
    }
    let provider = storage::provider_for(ctx).await?;
    let key = format!("stores/{}/themes/{theme}/thumbnail.webp", ctx.scope.member.store_id);
    provider.put(&key, &bytes, "image/webp").await?;
    let url = provider.public_url(&key);
    let url = format!("{url}{}v={}", if url.contains('?') { "&" } else { "?" }, chrono::Utc::now().timestamp_millis());
    exec_c(ctx, r#"update "theme" set "thumbnail_url" = $2 where "theme"."id" = $1"#, &[theme, &url]).await?;
    Ok(url)
}

// ---- themes.webPerformance --------------------------------------------------------------------

/// `themes.webPerformance` (`webPerformance`): p75 per Core Web Vital over 28 days (20 samples
/// at least) and page loads by device.
pub async fn themes_web_performance(ctx: &Ctx<'_>, i: In) -> R<V> {
    let since = chrono::Utc::now() - chrono::Duration::days(28);
    let rows = query_c(
        ctx,
        r#"select "web_vital"."metric", count(*)::int, percentile_cont(0.75) within group (order by "web_vital"."value") from "web_vital" where "web_vital"."created_at" >= $1 group by "web_vital"."metric""#,
        &[&since],
    )
    .await?;
    let devices = query_c(ctx, r#"select "web_vital"."device", count(*)::int from "web_vital" where ("web_vital"."created_at" >= $1 and "web_vital"."metric" = 'LCP') group by "web_vital"."device""#, &[&since]).await?;
    let mut metrics = vec![];
    let mut ready = false;
    for (metric, good, poor) in [("LCP", 2500.0, 4000.0), ("INP", 200.0, 500.0), ("CLS", 0.1, 0.25)] {
        let row = rows.iter().find(|r| r.get::<_, String>(0) == metric);
        let samples: i32 = row.map(|r| r.get(1)).unwrap_or(0);
        let p75: Option<f64> = row.and_then(|r| r.get::<_, Option<f64>>(2)).filter(|_| samples >= 20);
        ready |= p75.is_some();
        let rating = p75.map(|v| if v <= good { "good" } else if v > poor { "poor" } else { "needs-work" });
        metrics.push(V::obj().set("metric", metric).set("p75", p75.map(V::F).unwrap_or(V::Null)).set("rating", rating.map(|r| V::S(r.to_string())).unwrap_or(V::Null)).set("samples", samples as i64).build());
    }
    let loads = |d: &str| devices.iter().find(|r| r.get::<_, String>(0) == d).map(|r| r.get::<_, i32>(1) as i64).unwrap_or(0);
    let out = V::obj()
        .set("windowDays", 28i64)
        .set("ready", ready)
        .set("metrics", V::A(metrics))
        .set("pageLoads", V::obj().set("mobile", loads("mobile")).set("desktop", loads("desktop")).build())
        .build();
    // The activity middleware logs it: the name reads as a change, not a get/list.
    record_change(ctx, "themes.webPerformance", &i, &out).await;
    Ok(out)
}

// ---- automations.runNow ----------------------------------------------------------------------
//
// `runNow` (core automations/engine/runs.ts) and the manual branch of `startRuns`
// (engine/trigger.ts). The run insert, dedupe, breaker, switch-off and metering are copied from
// worker-rs `jobs/automations/{mod,trigger}.rs` (`start_runs`, `meter_run`, `note_usage`,
// `switch_off`, `recent_runs`); plan.md notes the duplicate for a shared crate later.

const MAX_RUNS_PER_SUBJECT_HOUR: i64 = 50;

pub(super) fn catalogue() -> &'static Value {
    konst!("automations_catalogue")
}

/// `storePieces` → `pieceCatalogue` (no app adds pieces today; the catalogue's builtin lists).
pub(super) struct Pieces {
    triggers: Vec<&'static Value>,
    actions: Vec<&'static Value>,
}

impl Pieces {
    pub(super) async fn of(ctx: &Ctx<'_>) -> R<Pieces> {
        let installed = super::kit::installed(ctx).await?;
        let on = installed.iter().any(|a| a == "automations");
        let base = &catalogue()["builtin"][if on { "on" } else { "off" }];
        let mut triggers: Vec<&Value> = base["triggers"].as_array().into_iter().flatten().collect();
        let mut actions: Vec<&Value> = base["actions"].as_array().into_iter().flatten().collect();
        if on {
            for p in catalogue()["plugins"].as_array().into_iter().flatten().filter(|p| p["id"].as_str().is_some_and(|id| installed.iter().any(|a| a == id))) {
                let (t, a) = (p["triggers"].as_array().map_or(0, Vec::len), p["actions"].as_array().map_or(0, Vec::len));
                if t + a > 0 {
                    return Err(back("an app's own automation pieces (no config programs for them)"));
                }
                triggers.extend(p["triggers"].as_array().into_iter().flatten());
                actions.extend(p["actions"].as_array().into_iter().flatten());
            }
        }
        Ok(Pieces { triggers, actions })
    }
    fn trigger(&self, id: &str) -> Option<&'static Value> {
        self.triggers.iter().rev().find(|a| a["id"] == id).copied()
    }
    pub(super) fn action(&self, id: &str) -> Option<&'static Value> {
        self.actions.iter().rev().find(|a| a["id"] == id).copied()
    }
}

/// `configSchema.safeParse(config).success` from tools/zod.ts's program of every piece's schema.
fn config_ok(kind: char, id: &str, config: Option<&Value>) -> R<bool> {
    let name = format!("{kind}:{id}");
    let prog = zprog!("c9_piece_configs");
    let node = prog["keys"].as_array().into_iter().flatten().find(|k| k[0] == name.as_str()).map(|k| &k[1]).ok_or_else(|| back(format!("no config program for {name}")))?;
    match super::zparse::parse(node, config) {
        Ok(v) => Ok(v.is_some()),
        Err(super::zparse::ZErr::Invalid) => Ok(false),
        Err(super::zparse::ZErr::Unsupported(why)) => Err(back(why)),
    }
}

/// `nodeSubjects`: each node's record type, walking from the start (a loop over found records
/// switches to their type).
fn node_subjects(def: &Value, trigger_subject: &str) -> HashMap<String, String> {
    let nodes = &def["nodes"];
    let mut out: HashMap<String, String> = HashMap::new();
    let mut stack: Vec<(Option<String>, String)> = vec![(def["start"].as_str().map(str::to_string), trigger_subject.to_string())];
    while let Some((id, subject)) = stack.pop() {
        let Some(node) = id.as_deref().and_then(|i| nodes.get(i)).filter(|n| n.is_object()) else { continue };
        let nid = node["id"].as_str().unwrap_or_default().to_string();
        if out.contains_key(&nid) {
            continue;
        }
        out.insert(nid, subject.clone());
        let at = |k: &str| node[k].as_str().map(str::to_string);
        match node["kind"].as_str() {
            Some("forEach") => {
                let source = at("source").and_then(|s| nodes.get(&s));
                let body_subject = match source {
                    Some(s) if s["kind"] == "find" => s["resource"].as_str().unwrap_or_default().to_string(),
                    _ => subject.clone(),
                };
                stack.push((at("body"), body_subject));
                stack.push((at("next"), subject));
            }
            Some("condition") => {
                stack.push((at("next"), subject.clone()));
                stack.push((at("otherwise"), subject));
            }
            _ => stack.push((at("next"), subject)),
        }
    }
    out
}

/// `pieceIssues(def, …).length === 0`: every piece known, configured, fitting its subject, on the
/// plan, and within the member's permissions.
pub(super) fn pieces_allowed(ctx: &Ctx<'_>, def: &Value, pieces: &Pieces, plan: &str) -> R<bool> {
    let trig_type = def["trigger"]["type"].as_str().unwrap_or_default();
    let Some(trigger) = pieces.trigger(trig_type) else { return Ok(false) };
    if !config_ok('t', trig_type, def["trigger"].get("config"))? {
        return Ok(false);
    }
    let limits = &catalogue()["limits"][plan];
    let connectors = limits["connectors"].as_bool().ok_or_else(|| back(format!("unknown plan {plan}")))?;
    let rank = |t: &str| ["starter", "growth", "pro", "scale"].iter().position(|x| *x == t);
    let trigger_subject = trigger["subject"].as_str().unwrap_or_default();
    let subjects = node_subjects(def, trigger_subject);
    for node in def["nodes"].as_object().into_iter().flat_map(|m| m.values()) {
        if node["kind"] != "action" {
            continue;
        }
        let action_id = node["action"].as_str().unwrap_or_default();
        let Some(a) = pieces.action(action_id) else { return Ok(false) };
        if !config_ok('a', action_id, node.get("config"))? {
            return Ok(false);
        }
        let subject = subjects.get(node["id"].as_str().unwrap_or_default()).map(String::as_str).unwrap_or(trigger_subject);
        let fits = a["subjects"] == "any" || a["subjects"].as_array().is_some_and(|s| s.iter().any(|x| x == subject));
        if !fits {
            return Ok(false);
        }
        let allowed = if a["external"] == true && a["resource"] == "external" {
            connectors
        } else {
            match (rank(plan), a["planTier"].as_str().and_then(rank)) {
                (Some(p), Some(t)) => p >= t,
                _ => return Err(back("unknown plan tier")),
            }
        };
        if !allowed {
            return Ok(false);
        }
        let perm = a["permission"].as_str().unwrap_or_default();
        if !ctx.scope.is_owner && !ctx.scope.permissions.iter().any(|p| p == perm) {
            return Ok(false);
        }
        if a["approvalOwnerOnly"] == true && node.get("needsApproval") == Some(&Value::Bool(false)) && !ctx.scope.is_owner {
            return Ok(false);
        }
    }
    Ok(true)
}

fn wf_err(code: &'static str, status: u16, msg: &str) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}

async fn outbox_alert(ctx: &Ctx<'_>, payload: Value) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "outbox_event" ("id", "store_id", "type", "payload") values ({NEW_ID_SQL}, $1, 'automation.owner_alert', $2)"#),
        &[&ctx.scope.member.store_id, &payload],
    )
    .await?;
    Ok(())
}

/// `noteUsageAlert`.
async fn note_usage(ctx: &Ctx<'_>, month: &str, level: u8, runs: i64, limit: i64, now: DateTime<Utc>) -> R<()> {
    let sql = if level == 80 {
        r#"update "automation_usage" set "warned_at_80" = $3 where ("automation_usage"."store_id" = $1 and "automation_usage"."month" = $2 and "automation_usage"."warned_at_80" is null) returning "store_id""#
    } else {
        r#"update "automation_usage" set "warned_at_100" = $3 where ("automation_usage"."store_id" = $1 and "automation_usage"."month" = $2 and "automation_usage"."warned_at_100" is null) returning "store_id""#
    };
    if query_c(ctx, sql, &[&ctx.scope.member.store_id, &month, &now]).await?.is_empty() {
        return Ok(());
    }
    let kind = if level == 80 { "usage_80" } else { "usage_100" };
    outbox_alert(ctx, json!({ "ownerAlert": { "kind": kind, "runs": runs, "limit": limit } })).await
}

/// `meterRun`: one run off this month's allowance; false at the limit.
async fn meter_run(ctx: &Ctx<'_>, plan: &str, now: DateTime<Utc>) -> R<bool> {
    let limit = catalogue()["limits"][plan]["runsPerMonth"].as_i64().ok_or_else(|| back(format!("unknown plan {plan}")))?;
    let month = super::kit_batch8::day_key_ist(now.timestamp_millis())[..7].to_string();
    let runs: Option<i64> = query_opt_c(
        ctx,
        r#"insert into "automation_usage" ("store_id", "month", "runs") values ($1, $2, 1) on conflict ("store_id", "month") do update set "runs" = "automation_usage"."runs" + 1 where "automation_usage"."runs" < $3 returning "runs""#,
        &[&ctx.scope.member.store_id, &month, &(limit as i32)],
    )
    .await?
    .map(|r| r.get::<_, i32>(0) as i64);
    if runs.is_none_or(|r| r >= limit) {
        note_usage(ctx, &month, 100, limit, limit, now).await?;
    }
    let Some(runs) = runs else { return Ok(false) };
    if runs >= (limit as f64 * 0.8).ceil() as i64 {
        note_usage(ctx, &month, 80, runs, limit, now).await?;
    }
    Ok(true)
}

async fn recent_runs(ctx: &Ctx<'_>, wf: &Uuid, subject_type: &str, subject: &Uuid, since: DateTime<Utc>) -> R<i64> {
    let r = query_one_c(
        ctx,
        r#"select count(*)::int8 from "automation_run" where ("automation_run"."workflow_id" = $1 and "automation_run"."subject_type" = $2 and "automation_run"."subject_id" = $3 and "automation_run"."started_at" >= $4 and "automation_run"."status" <> 'skipped')"#,
        &[wf, &subject_type, subject, &since],
    )
    .await?;
    Ok(r.get(0))
}

/// `switchOffWithProblem`.
async fn switch_off(ctx: &Ctx<'_>, wf: &Uuid, problem: &str) -> R<()> {
    let before = query_opt_c(ctx, r#"select "status", "store_id" from "automation_workflow" where "automation_workflow"."id" = $1 for update"#, &[wf]).await?;
    exec_c(ctx, r#"update "automation_workflow" set "status" = 'off', "problem" = $2, "updated_at" = $3 where "automation_workflow"."id" = $1"#, &[wf, &problem, &now()]).await?;
    if before.is_some_and(|b| b.get::<_, String>(0) == "on") {
        outbox_alert(ctx, json!({ "ownerAlert": { "kind": "switched_off", "workflowId": wf.to_string(), "problem": problem } })).await?;
    }
    Ok(())
}

/// `automations.runNow`: the member's "Run automation" on picked records; each started run's
/// step job is queued (`enqueueRunStep`).
pub async fn automations_run_now(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c9_run_now"), &i)?;
    let wf_raw = s_at(&p, "workflowId").unwrap_or_default().to_string();
    let subject_type = s_at(&p, "subjectType").unwrap_or_default().to_string();
    let request_id = s_at(&p, "requestId").unwrap_or_default().to_string();
    let ids: Vec<String> = p["ids"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect();
    let sid = ctx.scope.member.store_id;
    let trigger = format!("manual.{subject_type}");
    // `listManualWorkflows`: storePieces, storePlanId (`ensureStorePlan`).
    let pieces = Pieces::of(ctx).await?;
    super::store_plan_row::ensure(ctx).await?;
    let plan: String = query_opt_c(ctx, r#"select "plan" from "store_plan" where "store_plan"."store_id" = $1"#, &[&sid]).await?.map(|r| r.get(0)).ok_or_else(|| back("store_plan missing after ensureStorePlan (TS throws)"))?;
    let not_found = || wf_err("NOT_FOUND", 404, "This workflow is off or cannot run on these records");
    // `manual.find((w) => w.id === input.workflowId)`: the ids are compared as text.
    let Ok(wf) = Uuid::parse_str(&wf_raw) else { return Err(not_found()) };
    if wf.to_string() != wf_raw {
        return Err(not_found());
    }
    let row = query_opt_c(
        ctx,
        r#"select "automation_workflow"."origin", "automation_version"."id", "automation_version"."definition" from "automation_workflow" left join "automation_version" on "automation_version"."id" = "automation_workflow"."published_version_id" where ("automation_workflow"."id" = $1 and "automation_workflow"."store_id" = $2 and "automation_workflow"."status" = 'on' and "automation_workflow"."trigger_type" = $3)"#,
        &[&wf, &sid, &trigger],
    )
    .await?;
    let Some(row) = row else { return Err(not_found()) };
    let origin: String = row.get(0);
    let version: Option<Uuid> = row.get(1);
    let raw: Option<Value> = row.get(2);
    let (Some(version), Some(raw)) = (version, raw) else { return Err(not_found()) };
    let Some(def) = super::zparse::safe_parse(zprog!("workflow_def"), &raw).map_err(back)? else { return Err(not_found()) };
    if !pieces_allowed(ctx, &def, &pieces, &plan)? {
        return Err(wf_err("FORBIDDEN", 403, "Your role cannot do every step of this workflow"));
    }
    let dedupe = def["settings"]["dedupeMinutes"].as_f64().filter(|m| *m != 0.0);
    if dedupe.is_some_and(|m| m.fract() != 0.0) {
        return Err(back("fractional dedupe minutes"));
    }
    let start = def["start"].as_str().map(str::to_string);
    let metered = origin != "growth";
    let mut started: Vec<(Uuid, i64)> = vec![];
    let mut skipped = 0i64;
    for id in &ids {
        let at = now();
        let subject = Uuid::parse_str(id).map_err(|_| back("record id"))?;
        // `orderFacts`: a manual run still needs the order to exist; imported, draft and test
        // orders are allowed for a member's own "Run automation".
        let mut facts: (bool, Option<Uuid>, Option<Uuid>, Option<String>) = (false, None, None, None);
        if subject_type == "order" {
            let Some(o) = query_opt_c(ctx, r#"select "id", "is_test", "customer_id", "email" from "order" where "order"."id" = $1"#, &[&subject]).await? else { continue };
            facts = (o.get(1), Some(o.get(0)), o.get(2), o.get(3));
        }
        let mut reason: Option<&str> = None;
        if let Some(m) = dedupe {
            if recent_runs(ctx, &wf, &subject_type, &subject, at - chrono::Duration::milliseconds((m * 60_000.0) as i64)).await? > 0 {
                reason = Some("dedupe");
            }
        }
        if reason.is_none() && recent_runs(ctx, &wf, &subject_type, &subject, at - chrono::Duration::hours(1)).await? >= MAX_RUNS_PER_SUBJECT_HOUR {
            reason = Some("circuit_breaker");
            switch_off(ctx, &wf, &format!("Switched off: it ran more than {MAX_RUNS_PER_SUBJECT_HOUR} times in an hour on one record")).await?;
        }
        let status = if reason.is_some() { "skipped" } else { "queued" };
        let finished = reason.map(|_| at);
        let key = format!("manual:{request_id}:{id}");
        let data = json!({ "requestId": request_id });
        let inserted = query_opt_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
                r#"insert into "automation_run" ("id", "store_id", "workflow_id", "version_id", "trigger_type", "trigger_key", "subject_type", "subject_id", "status", "cursor", "next_at", "depth", "caused_by_run_id", "is_test", "metered", "trigger_data", "requested_by", "customer_id", "cart_id", "order_id", "email", "phone", "name", "stop_reason", "started_at", "finished_at")
                   values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, null, $11, $12, $13, $14, $15, null, $16, $17, null, null, $18, $10, $19)
                   on conflict ("workflow_id", "trigger_key") do nothing returning "id""#
            ),
            &[&sid, &wf, &version, &trigger, &key, &subject_type, &subject, &status, &start, &at, &facts.0, &metered, &data, &ctx.session.user_id, &facts.2, &facts.1, &facts.3, &reason, &finished],
        )
        .await?;
        let Some(inserted) = inserted else { continue };
        let run: Uuid = inserted.get(0);
        exec_c(
            ctx,
            r#"insert into "automation_run_record" ("run_id", "store_id", "record_type", "record_id", "role") values ($1, $2, $3, $4, 'subject') on conflict do nothing"#,
            &[&run, &sid, &subject_type, &subject],
        )
        .await?;
        if reason.is_some() {
            skipped += 1;
            continue;
        }
        if metered && !meter_run(ctx, &plan, at).await? {
            exec_c(ctx, r#"update "automation_run" set "status" = 'skipped', "stop_reason" = 'plan_limit', "finished_at" = $2 where "automation_run"."id" = $1"#, &[&run, &at]).await?;
            skipped += 1;
            continue;
        }
        started.push((run, at.timestamp_millis()));
    }
    for (run, at) in &started {
        bull_writer::enqueue_run_step(&sid.to_string(), &run.to_string(), *at).await;
    }
    let out = V::obj().set("started", started.len() as i64).set("skipped", skipped).set("requestId", request_id).build();
    record_change(ctx, "automations.runNow", &i, &out).await;
    Ok(out)
}
