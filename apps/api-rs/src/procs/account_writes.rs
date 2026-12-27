//! Account → Notifications and the photo (routers/account.ts): the member's own alert switches
//! for this store, the push "Send a test", "Change photo" (`setAvatar`) and "Remove photo". All
//! are the caller's own rows.
//!
//! The photo (core member-account/avatar.ts `processAvatar`, account.service.ts
//! `setMemberAvatar`): the data URL decoded like `Buffer.from(.., 'base64')`, auto-rotated by its
//! EXIF orientation, resized to cover a 256 square from the centre (Lanczos 3, sharp's kernel)
//! and stored as WebP at `stores/<store>/avatars/<user>/<random uuid>.webp` in the store's
//! storage (storage.rs), the member's `image` pointed at its public URL, the previous photo
//! deleted when it is this member's in this store. The `image` crate writes lossless WebP:
//! sharp's lossy quality 82 is not copied, so the stored bytes (and size) differ; the size,
//! format, key and URL are the same.
//!
//! Hands back: no `SETTINGS_SECRET` (TS reads it up front), a phone notification channel
//! (`storeHasWhatsapp` resolves the registry), no Redis for a rate limit or the push queue,
//! storage that is the local folder, a photo sharp reads that the `image` crate does not (GIF,
//! TIFF, AVIF/HEIF, SVG, an animated WebP) or that fails to decode here (sharp may still read
//! it). All before the rate limit is counted.
use serde_json::{json, Map, Value};

use super::bull_writer::{after_commit, OwnedJob, P};
use super::writes::record_change;
use super::zparse::safe_parse;
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::{encode, Out, RpcError, V};
use crate::Ctx;

const ANY_WRITE: Spec = Spec { required: None, any: &[], write: true };

pub const ROUTES: &[(&str, Spec)] = &[
    // TS's catalogue counts this read as a change (it is not in `isReadPath`): kept, TS bug filed.
    ("account.notifications", ANY_WRITE),
    ("account.updateNotifications", ANY_WRITE),
    ("account.sendPushTest", ANY_WRITE),
    ("account.removeAvatar", ANY_WRITE),
    ("account.setAvatar", ANY_WRITE),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    let r = match path {
        "account.notifications" => notifications(ctx).await,
        "account.updateNotifications" => update_notifications(ctx, &i).await,
        "account.sendPushTest" => send_push_test(ctx).await,
        "account.removeAvatar" => remove_avatar(ctx).await,
        "account.setAvatar" => set_avatar(ctx, &i).await,
        _ => return None,
    };
    if let Ok(v) = &r {
        record_change(ctx, path, &i, v).await;
    }
    Some(r)
}

fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `new Date()`: JS time is whole milliseconds.
fn now_ms() -> chrono::DateTime<chrono::Utc> {
    let n = chrono::Utc::now();
    chrono::DateTime::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}

fn secret(ctx: &Ctx<'_>) -> R<()> {
    ctx.keys.current.as_ref().map(|_| ()).ok_or_else(|| fb("no SETTINGS_SECRET in api-rs"))
}

/// `limit(context, scope, userId, rule, message)`: `ratelimit:<scope>:<userId>`.
async fn limit(ctx: &Ctx<'_>, scope: &str, max: i64, window_ms: i64, message: impl Fn(i64) -> String) -> R<()> {
    let rd = ctx.redis.ok_or_else(|| fb("no REDIS_URL (rate limit)"))?;
    let key = format!("ratelimit:{scope}:{}", ctx.scope.member.user_id);
    match crate::ba::limit::sliding(rd, &key, max, window_ms).await.map_err(|e| fb(format!("rate limit: {e}")))? {
        None => Ok(()),
        Some(retry_ms) => {
            let secs = ((retry_ms + 999) / 1000).max(1);
            let minutes = (secs + 59) / 60;
            Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, message(minutes))))
        }
    }
}

// ---- alert prefs (member-account/alert-prefs.ts) -------------------------------------------------

const PUSH_ALERTS: [&str; 7] = ["newOrder", "inboxMessage", "approvalWaiting", "lowStock", "paymentProblem", "contractUpdate", "appErrors"];

fn sw(email: bool, whatsapp: bool, push: bool) -> Value {
    json!({ "email": email, "whatsapp": whatsapp, "push": push })
}

/// `defaultMemberAlertPrefs(isOwner)`.
fn defaults(is_owner: bool) -> Map<String, Value> {
    let push = |a: &str| PUSH_ALERTS.contains(&a);
    let owner = |a: &str| sw(is_owner, false, push(a));
    let off = |a: &str| sw(false, false, push(a));
    let mut m = Map::new();
    m.insert("newOrder".into(), owner("newOrder"));
    m.insert("inboxMessage".into(), owner("inboxMessage"));
    m.insert("approvalWaiting".into(), off("approvalWaiting"));
    m.insert("lowStock".into(), off("lowStock"));
    m.insert("paymentProblem".into(), owner("paymentProblem"));
    m.insert("contractUpdate".into(), owner("contractUpdate"));
    m.insert("dailySummary".into(), json!({ "email": false, "whatsapp": false, "push": false, "hour": 20, "lastSentOn": null }));
    m.insert("weeklyReport".into(), json!({ "email": false, "whatsapp": false, "push": false, "lastSentOn": null }));
    m.insert("monthlyReport".into(), json!({ "email": false, "whatsapp": false, "push": false, "lastSentOn": null }));
    m.insert("appErrors".into(), owner("appErrors"));
    m.insert("bugReports".into(), sw(true, false, false));
    m
}

/// A whole number 0–23 as `z.number().int().min(0).max(23)` takes it.
fn hour_of(v: Option<&Value>) -> Option<i64> {
    let f = v?.as_f64()?;
    (f.fract() == 0.0 && (0.0..=23.0).contains(&f)).then_some(f as i64)
}

/// `storedSwitches` (push optional) → (email, whatsapp, push?); Err = the stored object is junk.
fn stored_switches(v: Option<&Value>, required: bool) -> Result<Option<(bool, bool, Option<bool>)>, ()> {
    match v {
        None if !required => Ok(None),
        Some(Value::Object(o)) => {
            let (Some(Value::Bool(e)), Some(Value::Bool(w))) = (o.get("email"), o.get("whatsapp")) else { return Err(()) };
            let p = match o.get("push") {
                None => None,
                Some(Value::Bool(b)) => Some(*b),
                Some(_) => return Err(()),
            };
            Ok(Some((*e, *w, p)))
        }
        _ => Err(()),
    }
}

/// `lastSentOn: z.string().nullable().optional()`.
fn last_sent(o: &Map<String, Value>) -> Result<Value, ()> {
    match o.get("lastSentOn") {
        None | Some(Value::Null) => Ok(Value::Null),
        Some(Value::String(s)) => Ok(Value::String(s.clone())),
        Some(_) => Err(()),
    }
}

/// `parseMemberAlertPrefs(raw, isOwner)`.
fn parse_prefs(raw: Option<&Value>, is_owner: bool) -> Map<String, Value> {
    let d = defaults(is_owner);
    parse_stored(raw, &d).unwrap_or(d)
}

fn parse_stored(raw: Option<&Value>, d: &Map<String, Value>) -> Result<Map<String, Value>, ()> {
    let Some(Value::Object(p)) = raw else { return Err(()) };
    const PLAIN: [(&str, bool); 8] = [
        ("newOrder", true),
        ("inboxMessage", false),
        ("approvalWaiting", false),
        ("lowStock", true),
        ("paymentProblem", true),
        ("contractUpdate", false),
        ("appErrors", true),
        ("bugReports", false),
    ];
    // Every field is checked first (Zod fails the whole object on any bad one).
    let mut plain: Vec<(&str, Option<(bool, bool, Option<bool>)>)> = Vec::new();
    for (k, req) in PLAIN {
        plain.push((k, stored_switches(p.get(k), req)?));
    }
    let daily = match p.get("dailySummary") {
        Some(Value::Object(o)) => o,
        _ => return Err(()),
    };
    let (de, dw, dp) = stored_switches(p.get("dailySummary"), true)?.ok_or(())?;
    let hour = hour_of(daily.get("hour")).ok_or(())?;
    let dls = last_sent(daily)?;
    let mut reports: Vec<(&str, Option<(bool, Value)>)> = Vec::new();
    for k in ["weeklyReport", "monthlyReport"] {
        let r = match stored_switches(p.get(k), false)? {
            None => None,
            Some((e, _, _)) => Some((e, last_sent(p.get(k).and_then(Value::as_object).ok_or(())?)?)),
        };
        reports.push((k, r));
    }
    let mut out = Map::new();
    let mut put = |k: &str, v: Value| {
        out.insert(k.to_string(), v);
    };
    let fill = |k: &str, s: Option<(bool, bool, Option<bool>)>| match s {
        Some((e, w, p)) => sw(e, w, p.unwrap_or(PUSH_ALERTS.contains(&k))),
        None => d[k].clone(),
    };
    let get = |k: &str| plain.iter().find(|(n, _)| *n == k).and_then(|(_, s)| *s);
    for k in ["newOrder", "inboxMessage", "approvalWaiting", "lowStock", "paymentProblem", "contractUpdate"] {
        put(k, fill(k, get(k)));
    }
    put("dailySummary", json!({ "email": de, "whatsapp": dw, "push": dp.unwrap_or(false), "hour": hour, "lastSentOn": dls }));
    for (k, r) in reports {
        put(
            k,
            match r {
                Some((e, ls)) => json!({ "email": e, "whatsapp": false, "push": false, "lastSentOn": ls }),
                None => d[k].clone(),
            },
        );
    }
    put("appErrors", fill("appErrors", get("appErrors")));
    put("bugReports", fill("bugReports", get("bugReports")));
    Ok(out)
}

async fn load_prefs(ctx: &Ctx<'_>) -> R<Map<String, Value>> {
    let row = query_opt_c(
        ctx,
        r#"select "notification_prefs" from "store_member" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#,
        &[&ctx.scope.member.store_id, &ctx.scope.member.user_id],
    )
    .await?;
    let raw: Option<Value> = row.and_then(|r| r.get(0));
    Ok(parse_prefs(raw.as_ref(), ctx.scope.is_owner))
}

/// `loadEnv(...).BUG_REPORTS_ENABLED` (as `kit_writes_store` reads it).
fn bug_reports() -> R<bool> {
    let v = std::env::var("BUG_REPORTS_ENABLED").ok().unwrap_or_else(|| "false".into());
    match v.trim().to_lowercase().as_str() {
        "true" | "1" | "yes" => Ok(true),
        "false" | "0" | "no" | "" => Ok(false),
        _ => Err(fb("BUG_REPORTS_ENABLED: a value loadEnv refuses")),
    }
}

/// `pushPublicKey()`: the public key while both VAPID keys are set.
fn push_public_key() -> Option<String> {
    let get = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    match (get("VAPID_PUBLIC_KEY"), get("VAPID_PRIVATE_KEY")) {
        (Some(p), Some(_)) => Some(p),
        _ => None,
    }
}

/// `account.notifications`: the member's switches and what the page needs around them.
async fn notifications(ctx: &Ctx<'_>) -> R<V> {
    secret(ctx)?;
    let bugs = bug_reports()?;
    let prefs = load_prefs(ctx).await?;
    let whatsapp = super::kit_writes_wave_o1::store_has_whatsapp(ctx).await?;
    let phone: Option<String> = query_opt_c(ctx, r#"select "phone" from "user" where "user"."id" = $1"#, &[&ctx.scope.member.user_id]).await?.and_then(|r| r.get(0));
    let name: Option<String> = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.map(|r| r.get(0));
    let contracts = super::kit_batch2::contracts_settings(ctx, In::new(Value::Null)).await?;
    let contracts_on = encode(&contracts, &mut vec![], &mut vec![]).get("enabled") == Some(&Value::Bool(true));
    let devices: i64 = query_c(ctx, r#"select count(*)::int8 from "member_push_subscription" where "member_push_subscription"."user_id" = $1"#, &[&ctx.scope.member.user_id]).await?[0].get(0);
    Ok(V::obj()
        .set("storeName", name.unwrap_or_default())
        .set("prefs", V::J(Value::Object(prefs)))
        .set("whatsappAvailable", whatsapp)
        .set("hasPhone", phone.is_some_and(|p| !p.is_empty()))
        .set("bugReports", bugs)
        .set("contracts", contracts_on)
        .set("push", V::obj().set("publicKey", push_public_key().map(V::S).unwrap_or(V::Null)).set("devices", devices).build())
        .build())
}

fn switches_node(extra: Option<(&str, Value)>) -> Value {
    let b = json!({ "t": "bool" });
    let mut keys = vec![json!(["email", b]), json!(["whatsapp", b]), json!(["push", b])];
    if let Some((k, n)) = extra {
        keys.push(json!([k, n]));
    }
    json!({ "t": "obj", "mode": "strip", "keys": keys })
}

/// `account.updateNotifications` (`saveMemberAlertPrefs`): the member's own staff row only.
async fn update_notifications(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let hour = json!({ "t": "num", "int": "safeint", "gt": 0, "gtIncl": true, "lt": 23, "ltIncl": true });
    let mut keys = Vec::new();
    for k in ["newOrder", "inboxMessage", "approvalWaiting", "lowStock", "paymentProblem", "contractUpdate"] {
        keys.push(json!([k, switches_node(None)]));
    }
    keys.push(json!(["dailySummary", switches_node(Some(("hour", hour)))]));
    for k in ["weeklyReport", "monthlyReport", "appErrors", "bugReports"] {
        keys.push(json!([k, switches_node(None)]));
    }
    let prog = json!({ "t": "obj", "mode": "strip", "keys": keys });
    let input = match safe_parse(&prog, i.raw()) {
        Ok(Some(v)) => v,
        Ok(None) => return Err(fb("input: Zod refuses it (TS answers its own 400)")),
        Err(why) => return Err(fb(format!("input: {why}"))),
    };
    let before = load_prefs(ctx).await?;
    let mut next = input.as_object().cloned().unwrap_or_default();
    for k in ["weeklyReport", "monthlyReport"] {
        if let Some(Value::Object(o)) = next.get_mut(k) {
            o.insert("lastSentOn".into(), before[k]["lastSentOn"].clone());
        }
    }
    let same_hour = next["dailySummary"]["hour"].as_f64() == before["dailySummary"]["hour"].as_f64();
    if let Some(Value::Object(o)) = next.get_mut("dailySummary") {
        o.insert("lastSentOn".into(), if same_hour { before["dailySummary"]["lastSentOn"].clone() } else { Value::Null });
    }
    let next = Value::Object(next);
    exec_c(
        ctx,
        r#"update "store_member" set "notification_prefs" = $3, "updated_at" = $4 where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#,
        &[&ctx.scope.member.store_id, &ctx.scope.member.user_id, &next, &now_ms()],
    )
    .await?;
    Ok(V::J(next))
}

/// `account.sendPushTest`: one push to each of the member's devices, sent by the worker.
async fn send_push_test(ctx: &Ctx<'_>) -> R<V> {
    if !super::bull_writer::configured() {
        return Err(fb("no Redis for the push queue"));
    }
    limit(ctx, "push-test", 10, 3_600_000, |m| if m <= 1 { "Wait a minute before sending another test".into() } else { format!("Wait {m} minutes before sending another test") }).await?;
    // `enqueuePushTest`: job `test` on `{push}-send`, BullMQ's own numeric id.
    let data_json = json!({ "storeId": ctx.scope.member.store_id.to_string(), "testUserId": ctx.scope.member.user_id }).to_string();
    after_commit(OwnedJob {
        queue: "{push}-send",
        name: "test",
        data_json,
        job_id: String::new(),
        delay: 0,
        opts: vec![("attempts", P::n(1)), ("removeOnComplete", P::n(100)), ("removeOnFail", P::n(100))],
    });
    Ok(V::obj().set("ok", true).build())
}

/// `avatarKeyIn(url)`: `stores/<id>/avatars/<id>/<file>.webp` inside the URL.
fn avatar_key_in(url: &str) -> Option<&str> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"stores/[^/?#]+/avatars/[^/?#]+/[^/?#]+\.webp").expect("avatar regex")).find(url).map(|m| m.as_str())
}

/// `userId.replace(/[^\w-]/g, '')`.
fn clean_user(uid: &str) -> String {
    uid.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect()
}

/// `isOwnAvatarKey(key, storeId, userId)`.
fn own_avatar_key(key: &str, ctx: &Ctx<'_>) -> bool {
    let prefix = format!("stores/{}/avatars/{}/", ctx.scope.member.store_id, clean_user(&ctx.scope.member.user_id));
    key.starts_with(&prefix) && !key.contains("..") && !key[prefix.len()..].contains('/')
}

/// The key of the member's previous photo that `deleteOwnAvatar` would delete.
fn own_key_in(url: Option<&str>, ctx: &Ctx<'_>) -> Option<String> {
    url.and_then(avatar_key_in).filter(|k| own_avatar_key(k, ctx)).map(str::to_string)
}

/// `memberProfile(db, userId)`.
async fn profile(ctx: &Ctx<'_>) -> R<V> {
    let row = query_opt_c(ctx, r#"select "id", "name", "email", "image", "phone" from "user" where "user"."id" = $1"#, &[&ctx.scope.member.user_id]).await?;
    Ok(match row {
        None => V::Null,
        Some(r) => V::obj()
            .set("id", super::cell(&r, 0))
            .set("name", super::cell(&r, 1))
            .set("email", super::cell(&r, 2))
            .set("image", super::cell(&r, 3))
            .set("phone", super::cell(&r, 4))
            .build(),
    })
}

async fn image_of(ctx: &Ctx<'_>) -> R<Option<String>> {
    Ok(query_opt_c(ctx, r#"select "image" from "user" where "user"."id" = $1"#, &[&ctx.scope.member.user_id]).await?.and_then(|r| r.get(0)))
}

/// `account.removeAvatar` (`removeMemberAvatar`): back to initials; the stored photo is deleted
/// when it is this member's in this store (a failed delete never fails the change).
async fn remove_avatar(ctx: &Ctx<'_>) -> R<V> {
    secret(ctx)?;
    let uid = &ctx.scope.member.user_id;
    let before = image_of(ctx).await?;
    // TS resolves the storage only when the URL holds an avatar key, and deletes only its own.
    let storage = match before.as_deref().and_then(avatar_key_in) {
        Some(_) => Some(super::storage::provider_for(ctx).await?),
        None => None,
    };
    let own = own_key_in(before.as_deref(), ctx);
    if own.is_some() && matches!(storage, Some(super::storage::Provider::Local { .. })) {
        return Err(fb("the photo lives in local storage (TS deletes from its own folder)"));
    }
    exec_c(ctx, r#"update "user" set "image" = null, "updated_at" = $2 where "user"."id" = $1"#, &[uid, &now_ms()]).await?;
    if let (Some(key), Some(st)) = (own, storage.as_ref()) {
        let _ = st.delete(&key).await;
    }
    profile(ctx).await
}

// ---- account.setAvatar (member-account/avatar.ts) ----------------------------------------------

/// `AVATAR_SIZE`.
const AVATAR_SIZE: u32 = 256;
/// `AVATAR_MAX_UPLOAD_BYTES`.
const AVATAR_MAX_UPLOAD_BYTES: usize = 2 * 1024 * 1024;
/// `AVATAR_DATA_URL_MAX`: `'data:image/webp;base64,'.length + ceil(2 MiB / 3) * 4`.
const AVATAR_DATA_URL_MAX: usize = 23 + AVATAR_MAX_UPLOAD_BYTES.div_ceil(3) * 4;
/// media/pipeline.ts `LIMIT_INPUT_PIXELS`.
const LIMIT_INPUT_PIXELS: u64 = 40_000_000;
const UNREADABLE: &str = "That file is not a photo we can read. Try a JPG or PNG.";

/// What becomes of the photo: a 400 with TS's message, or a hand-back.
enum AvatarErr {
    Invalid(&'static str),
    Back(String),
}

/// `decodeAvatarDataUrl`: the regex `^data:image/(webp|jpeg|png);base64,([A-Za-z0-9+/]+={0,2})$`,
/// then Node's base64 decoding (a lone trailing character makes no byte).
fn decode_data_url(url: &str) -> Option<Vec<u8>> {
    let body = ["data:image/webp;base64,", "data:image/jpeg;base64,", "data:image/png;base64,"].iter().find_map(|p| url.strip_prefix(p))?;
    let core = body.strip_suffix("==").or_else(|| body.strip_suffix('=')).unwrap_or(body);
    let val = |b: u8| -> Option<u32> {
        Some(match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a') as u32 + 26,
            b'0'..=b'9' => (b - b'0') as u32 + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        })
    };
    if core.is_empty() {
        return None;
    }
    let mut out = Vec::with_capacity(core.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for b in core.bytes() {
        acc = (acc << 6) | val(b)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// The formats sharp reads that the `image` crate here does not.
fn sharp_only_format(b: &[u8]) -> Option<&'static str> {
    let lead = b.iter().position(|c| !c.is_ascii_whitespace()).map_or(b, |i| &b[i..]);
    if b.starts_with(b"GIF8") {
        Some("a GIF")
    } else if b.starts_with(b"II*\0") || b.starts_with(b"MM\0*") {
        Some("a TIFF")
    } else if b.get(4..8) == Some(b"ftyp") {
        Some("an AVIF/HEIF")
    } else if lead.starts_with(b"<") || lead.starts_with(b"\xEF\xBB\xBF<") {
        Some("an SVG/XML")
    } else {
        None
    }
}

/// An animated WebP (VP8X with the animation flag): sharp takes the first frame.
fn animated_webp(b: &[u8]) -> bool {
    b.len() > 21 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" && &b[12..16] == b"VP8X" && b[20] & 0x02 != 0
}

/// `processAvatar`: any accepted image in, a centred 256 square WebP out, auto-rotated, metadata
/// dropped, first frame only.
fn process_avatar(bytes: &[u8]) -> Result<Vec<u8>, AvatarErr> {
    use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
    if bytes.is_empty() {
        return Err(AvatarErr::Invalid("Choose a photo to upload"));
    }
    if bytes.len() > AVATAR_MAX_UPLOAD_BYTES {
        return Err(AvatarErr::Invalid("That photo is too large. Try a smaller one."));
    }
    if let Some(kind) = sharp_only_format(bytes) {
        return Err(AvatarErr::Back(format!("{kind} photo (sharp reads it, the image crate here does not)")));
    }
    if animated_webp(bytes) {
        return Err(AvatarErr::Back("an animated WebP photo (sharp takes its first frame)".into()));
    }
    let format = match image::guess_format(bytes) {
        Ok(f @ (ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP)) => f,
        Ok(f) => return Err(AvatarErr::Back(format!("a {f:?} photo (sharp may read it)"))),
        // Nothing sharp's prebuilt libvips reads either.
        Err(_) => return Err(AvatarErr::Invalid(UNREADABLE)),
    };
    let back = |e: image::ImageError| AvatarErr::Back(format!("photo does not decode here ({e}); sharp may read it"));
    let mut reader = ImageReader::new(std::io::Cursor::new(bytes));
    reader.set_format(format);
    let mut decoder = reader.into_decoder().map_err(back)?;
    let (w, h) = decoder.dimensions();
    if w as u64 * h as u64 > LIMIT_INPUT_PIXELS {
        return Err(AvatarErr::Invalid(UNREADABLE));
    }
    let orientation = decoder.orientation().map_err(back)?;
    let mut img = DynamicImage::from_decoder(decoder).map_err(back)?;
    img.apply_orientation(orientation);
    let out = img.resize_to_fill(AVATAR_SIZE, AVATAR_SIZE, image::imageops::FilterType::Lanczos3);
    let mut buf = Vec::new();
    let enc = image::codecs::webp::WebPEncoder::new_lossless(&mut buf);
    let res = if out.color().has_alpha() {
        let px = out.to_rgba8();
        enc.encode(px.as_raw(), AVATAR_SIZE, AVATAR_SIZE, image::ExtendedColorType::Rgba8)
    } else {
        let px = out.to_rgb8();
        enc.encode(px.as_raw(), AVATAR_SIZE, AVATAR_SIZE, image::ExtendedColorType::Rgb8)
    };
    res.map_err(|e| AvatarErr::Back(format!("WebP encode: {e}")))?;
    Ok(buf)
}

/// `randomUUID()`.
fn random_uuid() -> R<uuid::Uuid> {
    use ring::rand::SecureRandom;
    let mut b = [0u8; 16];
    ring::rand::SystemRandom::new().fill(&mut b).map_err(|_| fb("no random bytes"))?;
    Ok(uuid::Builder::from_random_bytes(b).into_uuid())
}

/// `account.setAvatar` (`setMemberAvatar`): the rate limit (20 an hour), the photo decoded and
/// re-encoded, stored, the member's `image` pointed at it, their previous photo in this store
/// deleted. Every hand-back comes before the limit is counted and before the bucket is touched.
async fn set_avatar(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let prog = json!({ "t": "obj", "mode": "strip", "keys": [["photo", { "t": "str", "ops": [{ "max": AVATAR_DATA_URL_MAX }] }]] });
    let input = match safe_parse(&prog, i.raw()) {
        Ok(Some(v)) => v,
        Ok(None) => return Err(fb("input: Zod refuses it (TS answers its own 400)")),
        Err(why) => return Err(fb(format!("input: {why}"))),
    };
    let photo = input["photo"].as_str().unwrap_or("");
    secret(ctx)?;
    // Worked out before the limit (so a hand-back leaves the count to TS); answered after it.
    let processed = match decode_data_url(photo) {
        None => Err(AvatarErr::Invalid(UNREADABLE)),
        Some(bytes) => process_avatar(&bytes),
    };
    if let Err(AvatarErr::Back(why)) = &processed {
        return Err(fb(why.clone()));
    }
    let storage = match &processed {
        Ok(_) => {
            let st = super::storage::provider_for(ctx).await?;
            if matches!(st, super::storage::Provider::Local { .. }) {
                return Err(fb("local storage (TS writes its own folder)"));
            }
            Some(st)
        }
        Err(_) => None,
    };
    limit(ctx, "member-avatar", 20, 3_600_000, |m| format!("Too many photo changes. Try again in about {m} minute(s).")).await?;
    let body = match processed {
        Ok(b) => b,
        Err(AvatarErr::Invalid(msg)) => return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, msg))),
        Err(AvatarErr::Back(why)) => return Err(fb(why)),
    };
    let Some(storage) = storage else { return Err(fb("storage")) };
    let key = format!("stores/{}/avatars/{}/{}.webp", ctx.scope.member.store_id, clean_user(&ctx.scope.member.user_id), random_uuid()?);
    storage.put(&key, &body, "image/webp").await?;
    let before = image_of(ctx).await?;
    exec_c(ctx, r#"update "user" set "image" = $2, "updated_at" = $3 where "user"."id" = $1"#, &[&ctx.scope.member.user_id, &storage.public_url(&key), &now_ms()]).await?;
    if let Some(old) = own_key_in(before.as_deref(), ctx) {
        // A photo that cannot be deleted only costs a few KB; never fail the change over it.
        let _ = storage.delete(&old).await;
    }
    profile(ctx).await
}

#[cfg(test)]
mod avatar_tests {
    use super::*;

    #[test]
    fn data_urls_like_node() {
        assert_eq!(decode_data_url("data:image/png;base64,aGk="), Some(b"hi".to_vec()));
        assert_eq!(decode_data_url("data:image/png;base64,aGk"), Some(b"hi".to_vec()));
        assert_eq!(decode_data_url("data:image/webp;base64,A"), Some(vec![]));
        assert_eq!(decode_data_url("data:image/gif;base64,aGk="), None);
        assert_eq!(decode_data_url("data:image/png;base64,"), None);
        assert_eq!(decode_data_url("data:image/png;base64,a=b"), None);
        assert_eq!(decode_data_url("data:image/png;base64,aGk==="), None);
        assert_eq!(AVATAR_DATA_URL_MAX, 2_796_227);
    }

    #[test]
    fn webp_square_out() {
        let img = image::RgbImage::from_fn(40, 20, |x, _| image::Rgb([x as u8 * 6, 10, 200]));
        let mut png = Vec::new();
        image::DynamicImage::ImageRgb8(img).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        let out = process_avatar(&png).ok().unwrap();
        let back = image::load_from_memory(&out).unwrap();
        assert_eq!((back.width(), back.height()), (256, 256));
        assert!(matches!(process_avatar(b"not a photo"), Err(AvatarErr::Invalid(_))));
        assert!(matches!(process_avatar(b"GIF89a...."), Err(AvatarErr::Back(_))));
    }
}
