//! The drops a theme reads (core theme-import/drops.ts, resource-drops.ts), printed as the
//! "Parity JSON" of mod.rs: every public field and getter a TypeScript drop has, with the same
//! values. Lazy reads go through [`LazyData`]; a miss prints what the TS drop prints for a miss
//! (null, or an empty list) and is filled in the next pass.
use super::listing::{liquid_filters, Query};
use super::model::*;
use super::LazyData;
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{json, Map, Value};
use std::cmp::Ordering;
use std::sync::Arc;

/// `numericId`: a v7 UUID as the number Shopify themes expect; anything else stays a string.
pub fn numeric_id(uuid: &str) -> Value {
    let b = uuid.as_bytes();
    let hex = |s: &str| s.chars().all(|c| c.is_ascii_hexdigit());
    if b.len() >= 19 && b[8] == b'-' && b[13] == b'-' && b[14] == b'7' && b[18] == b'-' && hex(&uuid[..8]) && hex(&uuid[9..13]) && hex(&uuid[15..18]) {
        let ms = i64::from_str_radix(&format!("{}{}", &uuid[..8], &uuid[9..13]), 16).unwrap_or(0) - 1_577_836_800_000;
        if ms >= 0 {
            return json!(ms * 4096 + i64::from_str_radix(&uuid[15..18], 16).unwrap_or(0));
        }
    }
    Value::String(uuid.to_string())
}

/// `urlNumber`: a stable number for an image only known by its URL.
pub fn url_number(url: &str) -> i64 {
    let mut h: i32 = 0;
    for u in url.encode_utf16() {
        h = h.wrapping_mul(31).wrapping_add(u as i32);
    }
    (h as i64).abs()
}

/// `handleize`.
pub fn handleize(value: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    let lower = value.to_lowercase();
    let mut out = String::new();
    let mut gap = false;
    for c in lower.nfkd() {
        if ('\u{300}'..='\u{36f}').contains(&c) || c == '\'' || c == '"' {
            continue;
        }
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if gap && !out.is_empty() {
                out.push('-');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out
}

pub fn iso(d: &DateTime<Utc>) -> String {
    d.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// JS default `sort()` on strings: by UTF-16 code units.
pub fn js_str_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

// ---- images ----

fn sized(variants: &Option<Value>) -> Vec<(f64, String)> {
    let Some(Value::Object(m)) = variants else { return vec![] };
    let mut out: Vec<(f64, String)> = m
        .iter()
        .filter_map(|(w, files)| {
            let t = w.trim();
            let n: f64 = if t.is_empty() { 0.0 } else { t.parse().ok()? };
            let file = files.get("webp").and_then(Value::as_str).filter(|f| !f.is_empty())?;
            n.is_finite().then(|| (n, file.to_string()))
        })
        .collect();
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(Ordering::Equal));
    out
}

fn num(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9e15 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

/// `ImageDrop` (without `preview_image`, which is the image itself).
pub fn image(i: &ImageData) -> Value {
    let width = i.width.unwrap_or(1600);
    let height = i.height.or(i.width).unwrap_or(1600);
    let srcset = sized(&i.variants).iter().map(|(w, f)| format!("{f} {}w", num(*w))).collect::<Vec<_>>().join(", ");
    json!({
        "src": i.url,
        "url": i.url,
        "alt": i.alt.clone().unwrap_or_default(),
        "width": width,
        "height": height,
        "aspect_ratio": num(width as f64 / height as f64),
        "id": match i.id.as_deref().filter(|s| !s.is_empty()) { Some(id) => numeric_id(id), None => json!(url_number(&i.url)) },
        "media_type": "image",
        "presentation": { "focal_point": "50.0% 50.0%" },
        "srcset": srcset,
    })
}

/// `imageDrop`: null without a URL.
pub fn image_or_null(i: Option<&ImageData>) -> Value {
    match i {
        Some(i) if !i.url.is_empty() => image(i),
        _ => Value::Null,
    }
}

// ---- products ----

fn variant(v: &VariantData, product_url: &str) -> Value {
    let img = image_or_null(v.image.as_ref());
    let opt = |i: usize| v.options.get(i).map(|s| json!(s)).unwrap_or(Value::Null);
    json!({
        "id": numeric_id(&v.id.to_string()),
        "title": v.title,
        "name": v.title,
        "price": v.price,
        "compare_at_price": v.compare_at_price,
        "available": v.available,
        "inventory_quantity": v.inventory_quantity,
        "inventory_management": "shopify",
        "inventory_policy": if v.preorder { "continue" } else { "deny" },
        "sku": v.sku.clone().unwrap_or_default(),
        "barcode": v.barcode.clone().unwrap_or_default(),
        "options": v.options,
        "option1": opt(0),
        "option2": opt(1),
        "option3": opt(2),
        "image": img,
        "featured_image": img,
        "featured_media": img,
        "media": v.media.iter().map(image).collect::<Vec<_>>(),
        "weight": v.weight_grams.unwrap_or(0),
        "requires_shipping": true,
        "taxable": true,
        "url": format!("{product_url}?variant={}", v.id),
        "unit_price_measurement": null,
        "selling_plan_allocations": [],
        "quantity_rule": { "min": 1, "max": null, "increment": 1 },
        "metafields": {},
        "incoming": false,
        "matched": true,
        "selected": false,
    })
}

/// `product.metafields` / `collection.metafields` for the parity JSON: namespace → key → field.
fn owner_fields(owner: &str, id: &str, data: &dyn LazyData) -> Value {
    let Ok(id) = uuid::Uuid::parse_str(id) else { return json!({}) };
    let mut out = Map::new();
    for f in data.metafields(owner, id).iter().flat_map(|l| l.iter()) {
        let ns = out.entry(f.namespace.clone()).or_insert_with(|| json!({}));
        // The value's Liquid form (MetafieldDrop) is not ported yet: raw value, `printed` null.
        ns[&f.field.key] = json!({
            "namespace": f.namespace, "key": f.field.key, "type": f.field.kind,
            "list": f.field.list, "value": f.field.value, "printed": null,
        });
    }
    Value::Object(out)
}

/// `ProductDrop`; `collections` as handles.
pub fn product(p: &ProductData, data: &dyn LazyData) -> Value {
    let url = format!("/products/{}", p.handle);
    let images: Vec<Value> = p.images.iter().map(image).collect();
    let variants: Vec<Value> = p.variants.iter().map(|v| variant(v, &url)).collect();
    let options_with_values: Vec<Value> = p
        .options
        .iter()
        .enumerate()
        .map(|(i, (name, values))| json!({ "name": name, "position": i + 1, "values": values, "selected_value": values.first() }))
        .collect();
    let prices: Vec<i64> = p.variants.iter().map(|v| v.price).collect();
    let compares: Vec<i64> = p.variants.iter().map(|v| v.compare_at_price.unwrap_or(0)).collect();
    let min = |x: &[i64]| x.iter().copied().min().unwrap_or(0);
    let max = |x: &[i64]| x.iter().copied().max().unwrap_or(0);
    let (pmin, pmax, cmin, cmax) = (min(&prices), max(&prices), min(&compares), max(&compares));
    let first = p.variants.iter().position(|v| v.available).or(if p.variants.is_empty() { None } else { Some(0) });
    let first = first.map(|i| variants[i].clone()).unwrap_or(Value::Null);
    let featured = images.first().cloned().unwrap_or(Value::Null);
    let mut by_name = Map::new();
    for o in &options_with_values {
        by_name.insert(o["name"].as_str().unwrap_or("").to_lowercase(), o.clone());
    }
    // The serializer reads the product by handle for its extra fields, like the TS one does.
    let own = data.product(&p.handle);
    let collections: Vec<Value> = p
        .collection_handles
        .iter()
        .filter(|h| data.collection(h).is_some())
        .map(|h| json!(h))
        .collect();
    json!({
        "id": numeric_id(&p.id.to_string()),
        "handle": p.handle,
        "title": p.title,
        "url": url,
        "description": p.description_html,
        "content": p.description_html,
        "vendor": p.vendor,
        "type": p.kind,
        "tags": p.tags,
        "images": images,
        "media": images,
        "featured_image": featured,
        "featured_media": featured,
        "variants": variants,
        "options": p.options.iter().map(|o| o.0.clone()).collect::<Vec<_>>(),
        "options_with_values": options_with_values,
        "price": pmin,
        "price_min": pmin,
        "price_max": pmax,
        "price_varies": pmin != pmax,
        "compare_at_price": if cmax == 0 { Value::Null } else { json!(cmax) },
        "compare_at_price_min": cmin,
        "compare_at_price_max": cmax,
        "compare_at_price_varies": cmin != cmax,
        "available": p.variants.iter().any(|v| v.available),
        "has_only_default_variant": p.variants.len() <= 1 && (p.options.is_empty() || p.options[0].0 == "Title"),
        "first_available_variant": first,
        "selected_variant": null,
        "selected_or_first_available_variant": first,
        "created_at": iso(&p.created_at),
        "published_at": iso(&p.created_at),
        "metafields": own.map(|o| owner_fields("product", &o.id.to_string(), data)).unwrap_or_else(|| json!({})),
        "gift_card": false,
        "requires_selling_plan": false,
        "selling_plan_groups": if p.preorder { json!([{ "id": "preorder", "name": "Pre-order", "app_id": "commerce", "selling_plans": [] }]) } else { json!([]) },
        "template_suffix": "",
        "quantity_price_breaks_configured": false,
        "collections": collections,
        "options_by_name": by_name,
    })
}

// ---- collections ----

/// What a collection was opened with: a listing (its own page, with the request's filters).
pub struct Listed<'q> {
    pub query: &'q Query,
}

/// `CollectionDrop`. `top`: the page's own collection, whose products print in full.
pub fn collection(c: &CollectionData, data: &dyn LazyData, listed: Option<Listed>, top: bool) -> Value {
    let url = format!("/collections/{}", c.handle);
    let listing = listed.as_ref().and_then(|l| data.listing(if c.id == "all" { None } else { Some(&c.id) }, l.query));
    // `products`: the listing's page, else the first 50 handles read lazily.
    let products: Vec<Option<Arc<ProductData>>> = if listed.is_some() {
        listing.as_ref().map(|l| l.products.iter().map(|p| Some(Arc::new(p.clone()))).collect()).unwrap_or_default()
    } else {
        match data.collection_product_handles(&c.handle) {
            Some(hs) => hs.iter().map(|h| data.product(h)).collect(),
            None => vec![],
        }
    };
    let printed: Vec<Value> = products
        .iter()
        .map(|p| match p {
            Some(p) if top => product(p, data),
            Some(p) => json!(p.handle),
            None => Value::Null,
        })
        .collect();
    let featured = match &c.image {
        Some(i) if !i.url.is_empty() => image(i),
        _ => products
            .first()
            .and_then(|p| p.as_ref())
            .and_then(|p| p.images.first())
            .map(image)
            .unwrap_or(Value::Null),
    };
    let mut tags: Vec<String> = vec![];
    let mut types: Vec<String> = vec![];
    let mut vendors: Vec<String> = vec![];
    for p in products.iter().flatten() {
        for t in &p.tags {
            if !tags.contains(t) {
                tags.push(t.clone());
            }
        }
        if !p.kind.is_empty() && !types.contains(&p.kind) {
            types.push(p.kind.clone());
        }
        if !p.vendor.is_empty() && !vendors.contains(&p.vendor) {
            vendors.push(p.vendor.clone());
        }
    }
    for l in [&mut tags, &mut types, &mut vendors] {
        l.sort_by(|a, b| js_str_cmp(a, b));
    }
    let filters = listing
        .as_ref()
        .map(|l| liquid_filters(&l.facets, &l.filters, &url, None, Some(&l.sort), l.filter_config.as_ref()))
        .unwrap_or_else(|| json!([]));
    json!({
        "id": c.id,
        "handle": c.handle,
        "title": c.title,
        "url": url,
        "description": c.description_html,
        "image": image_or_null(c.image.as_ref()),
        "all_products_count": c.products_count,
        "metafields": owner_fields("collection", &c.id, data),
        "default_sort_by": "manual",
        "template_suffix": "",
        "products_count": listing.as_ref().map(|l| l.total).unwrap_or(c.products_count),
        "sort_by": listing.as_ref().map(|l| l.sort.clone()).unwrap_or_default(),
        "filters": filters,
        "products": printed,
        "featured_image": featured,
        "all_tags": tags,
        "all_types": types,
        "all_vendors": vendors,
    })
}

// ---- menus ----

fn path_handle(url: &str, kind: &str) -> Option<String> {
    let rest = url.strip_prefix('/')?.strip_prefix(kind)?.strip_prefix('/')?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (h, tail) = rest.split_at(end);
    if h.is_empty() {
        return None;
    }
    let tail = tail.strip_prefix('/').unwrap_or(tail);
    if !(tail.is_empty() || tail.starts_with('?') || tail.starts_with('#')) {
        return None;
    }
    percent_decode(h)
}

/// `decodeURIComponent` (None where it would throw).
pub fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn levels(links: &[Value]) -> i64 {
    links.iter().map(|l| l["levels"].as_i64().unwrap_or(0)).max().map(|m| m + 1).unwrap_or(0)
}

fn link(l: &LinkData, data: &dyn LazyData) -> Value {
    let links: Vec<Value> = l.links.iter().map(|x| link(x, data)).collect();
    let object = if let Some(h) = path_handle(&l.url, "collections") {
        data.collection(&h).map(|c| collection(&c, data, None, false)).unwrap_or(Value::Null)
    } else if let Some(h) = path_handle(&l.url, "products") {
        data.product(&h).map(|p| product(&p, data)).unwrap_or(Value::Null)
    } else if let Some(h) = path_handle(&l.url, "pages") {
        data.page(&h).map(|p| page(&p)).unwrap_or(Value::Null)
    } else if let Some(h) = path_handle(&l.url, "blogs") {
        data.blog(&h).map(|b| blog(&b)).unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    json!({
        "title": l.title,
        "url": l.url,
        "type": l.kind,
        "handle": handleize(&l.title),
        "levels": levels(&links),
        "links": links,
        "active": false,
        "current": false,
        "child_active": false,
        "child_current": false,
        "object": object,
    })
}

/// `LinklistDrop`.
pub fn linklist(m: &MenuData, data: &dyn LazyData) -> Value {
    let links: Vec<Value> = m.links.iter().map(|l| link(l, data)).collect();
    json!({ "handle": m.handle, "title": m.title, "levels": levels(&links), "links": links })
}

// ---- pages and blogs ----

pub fn page(p: &PageData) -> Value {
    json!({
        "id": p.id.to_string(), "handle": p.handle, "title": p.title,
        "url": format!("/pages/{}", p.handle), "content": p.content_html, "metafields": {},
    })
}

pub fn article(a: &ArticleData) -> Value {
    let date = a.published_at.as_ref().map(iso);
    json!({
        "id": a.id.to_string(), "handle": a.handle, "title": a.title, "url": a.url, "author": a.author,
        "excerpt": a.excerpt_html,
        "excerpt_or_content": if a.excerpt_html.is_empty() { &a.content_html } else { &a.excerpt_html },
        "content": a.content_html,
        "image": image_or_null(a.image.as_ref()),
        "tags": a.tags,
        "published_at": date, "created_at": date,
        "comments_count": 0, "comments": [], "metafields": {},
    })
}

pub fn blog(b: &BlogData) -> Value {
    let mut tags: Vec<String> = vec![];
    for t in b.articles.iter().flat_map(|a| a.tags.iter()) {
        if !tags.contains(t) {
            tags.push(t.clone());
        }
    }
    json!({
        "id": b.id.to_string(), "handle": b.handle, "title": b.title, "url": b.url,
        "articles": b.articles.iter().map(article).collect::<Vec<_>>(),
        "articles_count": b.articles.len(),
        "all_tags": tags, "tags": tags,
    })
}

// ---- search ----

/// `SearchDrop`; `query` only on the search page.
pub fn search(query: Option<&Query>, data: &dyn LazyData) -> Value {
    let terms = query
        .and_then(|q| q.iter().find(|(k, _)| k == "q"))
        .and_then(|(_, v)| v.first())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let performed = !terms.is_empty();
    let listing = query.and_then(|q| data.listing(None, q));
    let results: Vec<Value> = if performed {
        listing.as_ref().map(|l| l.products.iter().map(|p| product(p, data)).collect()).unwrap_or_default()
    } else {
        vec![]
    };
    let filters = match (&listing, performed) {
        (Some(l), true) => liquid_filters(&l.facets, &l.filters, "/search", Some(&l.q), Some(&l.sort), l.filter_config.as_ref()),
        _ => json!([]),
    };
    json!({
        "types": ["product"],
        "default_sort_by": "relevance",
        "terms": terms,
        "performed": performed,
        "results": results,
        "results_count": if performed { listing.as_ref().map(|l| l.total).unwrap_or(0) } else { 0 },
        "sort_by": listing.as_ref().map(|l| l.sort.clone()).unwrap_or_default(),
        "filters": filters,
    })
}

// ---- setting values ----

/// `ColorDrop`.
pub fn color(value: &str) -> Value {
    let re = regex::Regex::new(r"(?i)^#?([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$").unwrap();
    let m = re.captures(value.trim());
    let hex6 = match m.as_ref().and_then(|m| m.get(1)) {
        Some(h) if h.as_str().len() == 3 => h.as_str().chars().flat_map(|c| [c, c]).collect::<String>(),
        Some(h) => h.as_str().to_string(),
        None => "000000".into(),
    };
    let ch = |i: usize| i64::from_str_radix(&hex6[i..i + 2], 16).unwrap_or(0);
    let (r, g, b) = (ch(0), ch(2), ch(4));
    let alpha = m.as_ref().and_then(|m| m.get(2)).map(|a| i64::from_str_radix(a.as_str(), 16).unwrap_or(0) as f64 / 255.0).unwrap_or(1.0);
    let alpha_text = if alpha.fract() == 0.0 { format!("{}", alpha as i64) } else { format!("{alpha}") };
    json!({
        "hex": format!("#{hex6}"), "red": r, "green": g, "blue": b, "alpha": num(alpha),
        "rgb": format!("{r} {g} {b}"), "rgba": format!("{r} {g} {b} / {alpha_text}"),
    })
}

/// `FontDrop`.
pub fn font(handle: &str) -> Value {
    let re = regex::Regex::new(r"^(.+)_([nio])(\d)$").unwrap();
    let m = re.captures(handle);
    let name = m.as_ref().map(|m| m[1].to_string()).unwrap_or_else(|| handle.to_string());
    let system = name.starts_with("system") || name == "sans-serif" || name == "serif";
    let family = if system {
        "-apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif".to_string()
    } else {
        name.split('_')
            .map(|w| {
                let mut c = w.chars();
                c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
            })
            .collect::<Vec<_>>()
            .join(" ")
    };
    let style = match m.as_ref().map(|m| &m[2]) {
        Some("i") => "italic",
        Some("o") => "oblique",
        _ => "normal",
    };
    json!({
        "family": family,
        "fallback_families": if name.contains("serif") && !name.contains("sans") { "serif" } else { "sans-serif" },
        "weight": m.as_ref().map(|m| m[3].parse::<i64>().unwrap_or(4)).unwrap_or(4) * 100,
        "style": style, "variants": [], "system": system, "handle": handle,
    })
}

/// `ColorSchemeDrop`: hex strings in its settings become colours.
pub fn color_scheme(id: &str, settings: &Value) -> Value {
    let re = regex::Regex::new(r"(?i)^#[0-9a-f]{3,8}$").unwrap();
    let mut out = Map::new();
    if let Some(m) = settings.as_object() {
        for (k, v) in m {
            out.insert(k.clone(), match v.as_str() { Some(s) if re.is_match(s) => color(s), _ => v.clone() });
        }
    }
    json!({ "id": id, "settings": out })
}

/// `VideoDrop`.
pub fn video(url: &str, mobile: Option<&str>, poster: Option<&ImageData>) -> Value {
    let mut sources = vec![json!({ "url": url, "mime_type": "video/mp4", "format": "mp4", "width": 1920, "height": 1080 })];
    if let Some(m) = mobile.filter(|m| !m.is_empty() && *m != url) {
        sources.push(json!({ "url": m, "mime_type": "video/mp4", "format": "mp4", "width": 1280, "height": 720 }));
    }
    json!({
        "media_type": "video", "id": url_number(url), "alt": "", "aspect_ratio": 16.0 / 9.0,
        "sources": sources, "preview_image": image_or_null(poster),
    })
}
