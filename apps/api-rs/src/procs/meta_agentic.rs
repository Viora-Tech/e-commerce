//! Sales channels reads and the knowledge base (`salesChannels.social`, `agentic`, `knowledge`,
//! `knowledgeSave`, `knowledgePublish`; packages/core/src/sales-channels/{service,client,
//! knowledge,knowledge-service}.ts). `knowledgeScan` stays on TS (an AI call).
use super::meta_channels::{can_connect_now, channel_state, load_settings};
use super::order_where::{COUNTS_AS_ORDER, NEW_MONEY};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};

const DAY: i64 = 86_400_000;
const PERIOD: i64 = 30;
const AI_AGENTS: [&str; 4] = ["chatgpt", "google_ai", "perplexity", "copilot"];
const SOCIAL: [&str; 4] = ["instagram", "facebook", "whatsapp", "google"];
const META: [&str; 3] = ["facebook", "instagram", "whatsapp"];

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn js_trim(s: &str) -> &str {
    super::mo_values::js_trim(s)
}

fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

// ---- channel orders --------------------------------------------------------------------------

/// `RULES` of client.ts: hosts and sources per channel, in `[...AI_AGENTS, ...SOCIAL_CHANNELS]` order.
const RULES: [(&str, &[&str], &[&str]); 8] = [
    ("chatgpt", &["chatgpt.com", "chat.openai.com"], &["chatgpt", "chatgpt.com", "openai"]),
    ("google_ai", &["gemini.google.com"], &["gemini", "google_ai_mode"]),
    ("perplexity", &["perplexity.ai"], &["perplexity", "perplexity.ai"]),
    ("copilot", &["copilot.microsoft.com"], &["copilot", "bing_copilot"]),
    ("instagram", &["instagram.com"], &["instagram", "ig"]),
    ("facebook", &["facebook.com", "fb.com", "fb.me"], &["facebook", "fb"]),
    ("whatsapp", &["whatsapp.com", "wa.me"], &["whatsapp", "wa"]),
    ("google", &[], &[]),
];

/// A field of the attribution as `(a.x ?? '')`: a string, or empty for null / missing. Anything
/// else (TS would throw on `.toLowerCase()`) hands back.
fn attr<'a>(a: &'a Value, k: &str) -> R<&'a str> {
    match a.get(k) {
        None | Some(Value::Null) => Ok(""),
        Some(Value::String(s)) => Ok(s.as_str()),
        Some(_) => Err(hand_back(format!("attribution.{k} is not text"))),
    }
}

/// `channelOfAttribution`.
fn channel_of(a: &Value) -> R<Option<&'static str>> {
    // `if (!a) return null`; any other non-object reads every field as undefined.
    if !a.is_object() {
        return Ok(None);
    }
    let host_raw = attr(a, "referrer")?.to_lowercase();
    let host = host_raw.strip_prefix("www.").unwrap_or(&host_raw);
    let source = attr(a, "source")?.to_lowercase();
    let medium = attr(a, "medium")?.to_lowercase();
    if source == "google" && ["organic_shopping", "shopping", "product_sync", "free_listings"].contains(&medium.as_str()) {
        return Ok(Some("google"));
    }
    for (id, hosts, sources) in RULES {
        let on_host = !host.is_empty() && hosts.iter().any(|h| host == *h || host.ends_with(&format!(".{h}")));
        if on_host || (!source.is_empty() && sources.contains(&source.as_str())) {
            return Ok(Some(id));
        }
    }
    if a.get("channel").and_then(Value::as_str) == Some("whatsapp") {
        return Ok(Some("whatsapp"));
    }
    Ok(None)
}

struct ChannelOrder {
    v: V,
    placed: DateTime<Utc>,
    total: i64,
    channel: &'static str,
}

/// `channelOrders`: every channel order of the last two periods, newest first.
async fn channel_orders(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<Vec<ChannelOrder>> {
    let since = now - chrono::Duration::milliseconds(2 * PERIOD * DAY);
    let sql = format!(
        // rust-api-ok: fixed fragments (new money, counts as order); the rest are parameters
        r#"select "order"."id", "order"."number", "order"."placed_at", ({NEW_MONEY})::int8, "order"."payment_status", "order"."fulfillment_status", "order"."attribution", "customer"."name", "order"."email", "order"."placed_at"::text from "order" left join "customer" on "customer"."id" = "order"."customer_id" where ("order"."status" <> 'draft' and "order"."is_test" = false and {COUNTS_AS_ORDER} and "order"."attribution" is not null and "order"."placed_at" >= $1) order by "order"."placed_at" desc limit 20000"#
    );
    let rows = query_c(ctx, &sql, &[&since]).await?;
    // Ties on placed_at: the database's order is not fixed between two copies.
    super::kit_batch8::ties(&rows, 9, "channel orders")?;
    let mut out = vec![];
    for r in &rows {
        let a: Value = r.get(6);
        let Some(channel) = channel_of(&a)? else { continue };
        let name: Option<String> = r.get(7);
        let email: Option<String> = r.get(8);
        let customer = match name.as_deref().map(js_trim).filter(|s| !s.is_empty()) {
            Some(n) => V::S(n.to_string()),
            None => email.filter(|e| !e.is_empty()).map(V::S).unwrap_or(V::Null),
        };
        let placed: DateTime<Utc> = r.get(2);
        let total: i64 = r.get(3);
        let v = V::obj()
            .set("id", super::cell(r, 0))
            .set("number", super::cell(r, 1))
            .set("placedAt", V::Date(placed))
            .set("totalPaise", total)
            .set("paymentStatus", super::cell(r, 4))
            .set("fulfillmentStatus", super::cell(r, 5))
            .set("customer", customer)
            .set("channel", channel)
            .build();
        out.push(ChannelOrder { v, placed, total, channel });
    }
    Ok(out)
}

fn totals<'a>(orders: impl Iterator<Item = &'a ChannelOrder>, now: DateTime<Utc>) -> (i64, i64, i64, i64) {
    let cut = now.timestamp_millis() - PERIOD * DAY;
    let mut t = (0, 0, 0, 0);
    for o in orders {
        if o.placed.timestamp_millis() >= cut {
            t.0 += 1;
            t.1 += o.total;
        } else {
            t.2 += 1;
            t.3 += o.total;
        }
    }
    t
}

fn totals_v(t: (i64, i64, i64, i64)) -> V {
    V::obj().set("orders", t.0).set("revenuePaise", t.1).set("prevOrders", t.2).set("prevRevenuePaise", t.3).build()
}

/// `dailySeries`: revenue per UTC day for this period and the one before, oldest first.
fn daily_series(orders: &[&ChannelOrder], now: DateTime<Utc>) -> V {
    let day_utc = |d: DateTime<Utc>| d.date_naive().and_hms_opt(0, 0, 0).expect("t").and_utc().timestamp_millis();
    let today = day_utc(now);
    let mut current = vec![0i64; PERIOD as usize];
    let mut previous = vec![0i64; PERIOD as usize];
    for o in orders {
        let day = (today - day_utc(o.placed)).div_euclid(DAY);
        let (list, at) = if day < PERIOD { (&mut current, PERIOD - 1 - day) } else { (&mut previous, 2 * PERIOD - 1 - day) };
        if at >= 0 && (at as usize) < list.len() {
            list[at as usize] += o.total;
        }
    }
    V::A(
        (0..PERIOD as usize)
            .map(|i| {
                let at = today - (PERIOD - 1 - i as i64) * DAY;
                let date = DateTime::<Utc>::from_timestamp_millis(at).expect("t").format("%Y-%m-%d").to_string();
                V::obj().set("date", date).set("paise", current[i]).set("previousPaise", previous[i]).build()
            })
            .collect(),
    )
}

/// `productVisibility(ctx, agents).active` and friends, from the controls read.
async fn product_counts(ctx: &Ctx<'_>) -> R<V> {
    let view = super::kit_batch3::sales_channel_controls(ctx, In::new(Value::Null)).await?;
    Ok(super::field(&fields(view)?, "products").clone())
}

fn fields(v: V) -> R<Vec<(String, V)>> {
    match v {
        V::O(f) => Ok(f),
        _ => Err(hand_back("not an object")),
    }
}

fn num(v: &V) -> i64 {
    match v {
        V::I(n) => *n,
        V::F(f) => *f as i64,
        _ => 0,
    }
}

/// `salesChannels.social` (`loadSocialOverview` + `connectNow`).
pub async fn social(ctx: &Ctx<'_>, i: In) -> R<V> {
    let channel = match i.raw().get("channel").and_then(Value::as_str) {
        Some(c) if SOCIAL.contains(&c) => c.to_string(),
        _ => return Err(hand_back("channel (zod 400 on TS)")),
    };
    let now = Utc::now();
    let settings = load_settings(ctx).await?;
    let orders = channel_orders(ctx, now).await?;
    let products = product_counts(ctx).await?;
    let active = match &products {
        V::O(f) => num(super::field(f, "active")),
        _ => 0,
    };
    let mine: Vec<&ChannelOrder> = orders.iter().filter(|o| o.channel == channel).collect();
    let meta: Vec<V> = if META.contains(&channel.as_str()) {
        META.iter()
            .map(|c| {
                let t = totals(orders.iter().filter(|o| o.channel == *c), now);
                V::obj().set("channel", *c).set("state", V::J(channel_state(&settings, c))).set("revenuePaise", t.1).set("orders", t.0).build()
            })
            .collect()
    } else {
        vec![]
    };
    Ok(V::obj()
        .set("channel", channel.clone())
        .set("state", V::J(channel_state(&settings, &channel)))
        .set("totals", totals_v(totals(mine.iter().copied(), now)))
        .set("series", daily_series(&mine, now))
        .set("activeProducts", active)
        .set("recent", V::A(mine.iter().take(5).map(|o| o.v.clone()).collect()))
        .set("meta", V::A(meta))
        .set("connectNow", can_connect_now(&channel))
        .build())
}

/// `salesChannels.agentic` (`loadAgenticOverview`).
pub async fn agentic(ctx: &Ctx<'_>, i: In) -> R<V> {
    let now = Utc::now();
    let settings = load_settings(ctx).await?;
    let orders = channel_orders(ctx, now).await?;
    let products = product_counts(ctx).await?;
    let ready = fields(super::kit_batch8::readiness(ctx, In::new(Value::Null)).await?)?;
    let score = super::field(&ready, "score").clone();
    let issues = match super::field(&ready, "issues") {
        V::A(a) => a.len() as i64,
        V::J(Value::Array(a)) => a.len() as i64,
        _ => return Err(hand_back("readiness issues")),
    };
    let agent_orders: Vec<&ChannelOrder> = orders.iter().filter(|o| AI_AGENTS.contains(&o.channel)).collect();
    let cut = now.timestamp_millis() - PERIOD * DAY;
    let agents: Vec<V> = AI_AGENTS
        .iter()
        .map(|a| {
            let n = agent_orders.iter().filter(|o| o.channel == *a && o.placed.timestamp_millis() >= cut).count() as i64;
            V::obj().set("agent", *a).set("state", V::J(channel_state(&settings, a))).set("orders", n).build()
        })
        .collect();
    let out = V::obj()
        .set("controls", V::J(settings.get("agents").cloned().unwrap_or(Value::Null)))
        .set("agents", V::A(agents))
        .set("totals", totals_v(totals(agent_orders.iter().copied(), now)))
        .set("products", products)
        .set("readiness", V::obj().set("score", score).set("issues", issues).build())
        .set("recent", V::A(agent_orders.iter().take(5).map(|o| o.v.clone()).collect()))
        .build();
    super::writes::record_change(ctx, "salesChannels.agentic", &i, &out).await;
    Ok(out)
}

// ---- knowledge base --------------------------------------------------------------------------

const KEYS: [(&str, &str); 13] = [
    ("description", "text"),
    ("audience", "text"),
    ("founded", "text"),
    ("location", "text"),
    ("brands", "tags"),
    ("categories", "tags"),
    ("values", "tags"),
    ("style", "text"),
    ("shipping", "text"),
    ("payments", "text"),
    ("returns", "text"),
    ("support", "text"),
    ("faq", "faq"),
];

fn kind_of(key: &str) -> &'static str {
    KEYS.iter().find(|(k, _)| *k == key).map(|(_, k)| *k).unwrap_or("text")
}

/// `z.string().trim().max(n)` (and `.min(min)`): the trimmed text, or None when zod refuses.
fn zstr(v: &Value, min: usize, max: usize) -> Option<String> {
    let s = js_trim(v.as_str()?);
    let n = len16(s);
    (n >= min && n <= max).then(|| s.to_string())
}

/// `KnowledgeValueSchema` (text, tags, faq with defaults) over a stored fact; None = refused.
fn value_of(o: &Map<String, Value>) -> Option<(String, Vec<String>, Vec<(String, String)>)> {
    let text = match o.get("text") {
        None => String::new(),
        Some(v) => zstr(v, 0, 600)?,
    };
    let tags = match o.get("tags") {
        None => vec![],
        Some(Value::Array(a)) if a.len() <= 12 => a.iter().map(|t| zstr(t, 1, 60)).collect::<Option<Vec<_>>>()?,
        Some(_) => return None,
    };
    let faq = match o.get("faq") {
        None => vec![],
        Some(Value::Array(a)) if a.len() <= 8 => a
            .iter()
            .map(|f| {
                let f = f.as_object()?;
                Some((zstr(f.get("q")?, 1, 200)?, zstr(f.get("a")?, 1, 600)?))
            })
            .collect::<Option<Vec<_>>>()?,
        Some(_) => return None,
    };
    Some((text, tags, faq))
}

fn empty(text: &str, tags: &[String], faq: &[(String, String)]) -> bool {
    js_trim(text).is_empty() && tags.is_empty() && faq.is_empty()
}

fn fact_json(text: &str, tags: &[String], faq: &[(String, String)], published: bool, source: &str, updated: Value) -> Value {
    json!({
        "text": text,
        "tags": tags,
        "faq": faq.iter().map(|(q, a)| json!({ "q": q, "a": a })).collect::<Vec<_>>(),
        "published": published,
        "source": source,
        "updatedAt": updated,
    })
}

/// `parseAgentKnowledge(preferences)`: known facts in page order, broken ones dropped.
fn parse_knowledge(prefs: &Value) -> Value {
    let raw = match prefs.as_object().and_then(|p| p.get("agentKnowledge")) {
        None | Some(Value::Null) => json!({}),
        Some(v) => v.clone(),
    };
    let Some(o) = raw.as_object() else {
        return json!({ "facts": {}, "scannedAt": null });
    };
    let facts_in = o.get("facts").and_then(Value::as_object).cloned().unwrap_or_default();
    let scanned = match o.get("scannedAt") {
        Some(Value::String(s)) => json!(s),
        _ => Value::Null,
    };
    let mut facts = Map::new();
    for (key, _) in KEYS {
        let Some(f) = facts_in.get(key).and_then(Value::as_object) else { continue };
        let Some((text, tags, faq)) = value_of(f) else { continue };
        if empty(&text, &tags, &faq) {
            continue;
        }
        let published = f.get("published").and_then(Value::as_bool).unwrap_or(false);
        let source = match f.get("source").and_then(Value::as_str) {
            Some("merchant") => "merchant",
            _ => "ai",
        };
        let updated = match f.get("updatedAt") {
            Some(Value::String(s)) => json!(s),
            _ => Value::Null,
        };
        facts.insert(key.to_string(), fact_json(&text, &tags, &faq, published, source, updated));
    }
    json!({ "facts": facts, "scannedAt": scanned })
}

async fn load_knowledge(ctx: &Ctx<'_>) -> R<Value> {
    let row = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    Ok(parse_knowledge(&row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null)))
}

async fn save_knowledge(ctx: &Ctx<'_>, next: &Value) -> R<()> {
    let patch = json!({ "agentKnowledge": next });
    exec_c(ctx, r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || $1::jsonb where "store"."id" = $2"#, &[&patch, &ctx.scope.member.store_id]).await?;
    Ok(())
}

/// `loadKnowledgeOverview`: the facts, their counts and the store's policies.
async fn overview(ctx: &Ctx<'_>) -> R<V> {
    let k = load_knowledge(ctx).await?;
    let facts = k["facts"].as_object().cloned().unwrap_or_default();
    let total = facts.len() as i64;
    let published = facts.values().filter(|f| f["published"] == json!(true)).count() as i64;
    let policies = match super::kit_batch3::policies_list(ctx, In::new(Value::Null)).await? {
        V::A(list) => list
            .into_iter()
            .map(|p| {
                let f = fields(p)?;
                Ok(V::obj().set("type", super::field(&f, "type").clone()).set("title", super::field(&f, "title").clone()).set("published", super::field(&f, "published").clone()).build())
            })
            .collect::<R<Vec<V>>>()?,
        _ => return Err(hand_back("policies list")),
    };
    Ok(V::obj()
        .set("facts", V::J(Value::Object(facts)))
        .set("scannedAt", V::J(k["scannedAt"].clone()))
        .set("counts", V::obj().set("published", published).set("total", total).build())
        .set("policies", V::A(policies))
        .build())
}

/// `salesChannels.knowledge`.
pub async fn knowledge(ctx: &Ctx<'_>, i: In) -> R<V> {
    let out = overview(ctx).await?;
    super::writes::record_change(ctx, "salesChannels.knowledge", &i, &out).await;
    Ok(out)
}

/// `s.slice(0, n)` in UTF-16 units; a cut through a surrogate pair hands back (JS keeps half).
fn slice16(s: &str, n: usize) -> R<String> {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return Ok(s.to_string());
    }
    String::from_utf16(&units[..n]).map_err(|_| hand_back("a cut through an emoji (JS keeps half of it)"))
}

/// `cleanValue(key, value)`.
fn clean_value(key: &str, text: Option<&str>, tags: Option<&[String]>, faq: Option<&[(String, String)]>) -> R<Option<(String, Vec<String>, Vec<(String, String)>)>> {
    let t = slice16(text.unwrap_or(""), 600)?;
    let mut seen: Vec<String> = vec![];
    for tag in tags.unwrap_or(&[]) {
        let x = js_trim(tag).to_string();
        if !x.is_empty() && !seen.contains(&x) {
            seen.push(x);
        }
    }
    let mut out_tags = vec![];
    for x in seen.iter().take(12) {
        out_tags.push(slice16(x, 60)?);
    }
    let mut out_faq = vec![];
    for (q, a) in faq.unwrap_or(&[]).iter().filter(|(q, a)| !js_trim(q).is_empty() && !js_trim(a).is_empty()).take(8) {
        out_faq.push((slice16(js_trim(q), 200)?, slice16(js_trim(a), 600)?));
    }
    // `KnowledgeValueSchema.parse` of the cut parts (it trims again; a refusal throws on TS).
    let mut obj = Map::new();
    obj.insert("text".into(), json!(t));
    obj.insert("tags".into(), json!(out_tags));
    obj.insert("faq".into(), Value::Array(out_faq.iter().map(|(q, a)| json!({ "q": q, "a": a })).collect()));
    let Some((text, tags, faq)) = value_of(&obj) else {
        return Err(hand_back("cleanValue's parse refused (TS throws)"));
    };
    let kind = kind_of(key);
    Ok(Some((
        if kind == "text" { text } else { String::new() },
        if kind == "tags" { tags } else { vec![] },
        if kind == "faq" { faq } else { vec![] },
    )))
}

/// `salesChannels.knowledgeSave` (`saveKnowledgeFact`): the merchant's words; empty removes it.
pub async fn knowledge_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    let key = match raw.get("key").and_then(Value::as_str) {
        Some(k) if KEYS.iter().any(|(x, _)| *x == k) => k.to_string(),
        _ => return Err(hand_back("key (zod 400 on TS)")),
    };
    let Some(value) = raw.get("value").and_then(Value::as_object) else {
        return Err(hand_back("value (zod 400 on TS)"));
    };
    // `KnowledgeValueSchema.partial()`: each part checked when given.
    let bad = || hand_back("value (zod 400 on TS)");
    let text = match value.get("text") {
        None => None,
        Some(v) => Some(zstr(v, 0, 600).ok_or_else(bad)?),
    };
    let tags = match value.get("tags") {
        None => None,
        Some(Value::Array(a)) if a.len() <= 12 => Some(a.iter().map(|t| zstr(t, 1, 60)).collect::<Option<Vec<_>>>().ok_or_else(bad)?),
        Some(_) => return Err(bad()),
    };
    let faq = match value.get("faq") {
        None => None,
        Some(Value::Array(a)) if a.len() <= 8 => Some(
            a.iter()
                .map(|f| {
                    let f = f.as_object()?;
                    Some((zstr(f.get("q")?, 1, 200)?, zstr(f.get("a")?, 1, 600)?))
                })
                .collect::<Option<Vec<_>>>()
                .ok_or_else(bad)?,
        ),
        Some(_) => return Err(bad()),
    };
    let mut k = load_knowledge(ctx).await?;
    let Some((t, g, f)) = clean_value(&key, text.as_deref(), tags.as_deref(), faq.as_deref())? else { return Err(hand_back("value: nothing to save")) };
    let facts = k["facts"].as_object_mut().expect("facts");
    if empty(&t, &g, &f) {
        facts.shift_remove(&key);
    } else {
        let published = facts.get(&key).and_then(|x| x["published"].as_bool()).unwrap_or(false);
        let now = Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
        facts.insert(key.clone(), fact_json(&t, &g, &f, published, "merchant", json!(now)));
    }
    save_knowledge(ctx, &k).await?;
    let out = overview(ctx).await?;
    super::writes::record_change(ctx, "salesChannels.knowledgeSave", &i, &out).await;
    Ok(out)
}

/// `salesChannels.knowledgePublish` (`publishKnowledgeFacts`).
pub async fn knowledge_publish(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    let keys: Vec<String> = match raw.get("keys").and_then(Value::as_array) {
        Some(a) if !a.is_empty() && a.len() <= 20 => a
            .iter()
            .map(|k| k.as_str().filter(|k| KEYS.iter().any(|(x, _)| x == k)).map(str::to_string))
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| hand_back("keys (zod 400 on TS)"))?,
        _ => return Err(hand_back("keys (zod 400 on TS)")),
    };
    let Some(published) = raw.get("published").and_then(Value::as_bool) else {
        return Err(hand_back("published (zod 400 on TS)"));
    };
    let mut k = load_knowledge(ctx).await?;
    let facts = k["facts"].as_object_mut().expect("facts");
    for key in &keys {
        if let Some(f) = facts.get_mut(key) {
            f["published"] = json!(published);
        }
    }
    save_knowledge(ctx, &k).await?;
    let out = overview(ctx).await?;
    super::writes::record_change(ctx, "salesChannels.knowledgePublish", &i, &out).await;
    Ok(out)
}
