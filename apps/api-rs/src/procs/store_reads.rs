//! Settings reads: `store.origin` (the shop's public address) and `store.getGeneral` (Settings ›
//! General form, core `presentStoreGeneral`).
use super::{query_opt_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use serde_json::Value;

/// `store.origin`: `https://<live primary domain>`, else STOREFRONT_URL's origin.
pub async fn origin(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::S(super::drafts::storefront_origin(ctx).await?))
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `StoreAddressSchema.safeParse(row.address ?? {})`: None when it fails (the form then shows
/// the empty address).
pub(super) fn store_address(v: Option<&Value>) -> Option<V> {
    let empty = serde_json::Map::new();
    let o = match v {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(o)) => o,
        Some(_) => return None,
    };
    let text = |k: &str, max: usize, default: &str| -> Option<String> {
        match o.get(k) {
            None => Some(default.to_string()),
            Some(Value::String(s)) => {
                let t = js_trim(s);
                (t.encode_utf16().count() <= max).then(|| t.to_string())
            }
            Some(_) => None,
        }
    };
    let pincode = text("pincode", usize::MAX, "")?;
    let pin_ok = pincode.is_empty() || regex::Regex::new(r"^[1-9][0-9]{5}$").expect("pin").is_match(&pincode);
    if !pin_ok {
        return None;
    }
    let mut out = V::obj()
        .set("line1", text("line1", 200, "")?)
        .set("line2", text("line2", 200, "")?)
        .set("city", text("city", 100, "")?)
        .set("state", text("state", 100, "")?)
        .set("pincode", pincode)
        .set("country", text("country", 2, "IN")?);
    match o.get("showInEmails") {
        None => {}
        Some(Value::Bool(b)) => out = out.set("showInEmails", *b),
        Some(_) => return None,
    }
    Some(out.build())
}

/// `store.getGeneral`.
pub async fn general(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = query_opt_c(
        ctx,
        r#"select "name", "currency", "contact_email", "contact_phone", "address", "gstin", "timezone", "gst_rate_percent", "money_format" from "store" where "store"."id" = $1"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let Some(r) = row else { return Ok(V::Null) };
    let address: Option<Value> = r.get(4);
    let address = store_address(address.as_ref()).unwrap_or_else(|| store_address(None).expect("empty address"));
    Ok(V::obj()
        .set("name", r.get::<_, String>(0))
        .set("currency", r.get::<_, String>(1))
        .set("contactEmail", r.get::<_, Option<String>>(2).unwrap_or_default())
        .set("contactPhone", r.get::<_, Option<String>>(3).unwrap_or_default())
        .set("address", address)
        .set("gstin", r.get::<_, Option<String>>(5).unwrap_or_default())
        .set("timezone", r.get::<_, String>(6))
        .set("gstRatePercent", r.get::<_, Option<i32>>(7).map(i64::from).unwrap_or(18))
        .set("moneyFormat", r.get::<_, Option<String>>(8).unwrap_or_default())
        .build())
}

const SETUP_ITEM_IDS: [&str; 7] = ["store", "payments", "shipping", "taxes", "domain", "notifications", "policies"];
const POLICY_TYPES: [&str; 5] = ["refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information"];

/// `setupProgress(items, after)`: counts and the next undone task after `after`, wrapping round.
fn setup_progress(items: &[(&str, bool)], after: Option<&str>) -> V {
    let from = after.and_then(|a| SETUP_ITEM_IDS.iter().position(|x| *x == a)).map(|n| n + 1).unwrap_or(0);
    let next = SETUP_ITEM_IDS[from..]
        .iter()
        .chain(SETUP_ITEM_IDS[..from].iter())
        .find(|id| items.iter().any(|(i, done)| i == *id && !done));
    V::obj()
        .set("items", V::A(items.iter().map(|(id, done)| V::obj().set("id", *id).set("done", *done).build()).collect()))
        .set("done", items.iter().filter(|(_, d)| *d).count() as i64)
        .set("total", items.len() as i64)
        .set("next", next.map(|n| V::S(n.to_string())).unwrap_or(V::Null))
        .build()
}

/// `store.setupChecklist` (`settingsChecklist`, services/settings-home.service.ts).
pub async fn setup_checklist(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let after = i.opt_enum("after", &SETUP_ITEM_IDS)?;
    let after = after.as_deref();
    let row = query_opt_c(
        ctx,
        r#"select "name", "contact_email", "address", "gstin", "payments", "notifications" from "store" where "store"."id" = $1"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let Some(r) = row else { return Ok(setup_progress(&[], after)) };
    let filled = |s: &str| !js_trim(s).is_empty();
    let address: Option<Value> = r.get(2);
    let a = store_address(address.as_ref()).unwrap_or_else(|| store_address(None).expect("empty address"));
    let field = |k: &str| match &a {
        V::O(f) => f.iter().find(|(x, _)| x == k).and_then(|(_, v)| if let V::S(s) = v { Some(s.clone()) } else { None }).unwrap_or_default(),
        _ => String::new(),
    };
    let store_done = filled(&r.get::<_, String>(0))
        && filled(&r.get::<_, Option<String>>(1).unwrap_or_default())
        && filled(&field("line1"))
        && filled(&field("city"))
        && filled(&field("pincode"));
    let payments: Option<Value> = r.get(4);
    let notifications: Option<Value> = r.get(5);
    let facts = query_opt_c(
        ctx,
        r#"select exists (select 1 from "shipping_rate" inner join "shipping_zone" on "shipping_zone"."id" = "shipping_rate"."zone_id"), exists (select 1 from "store_domain" where "store_domain"."kind" = 'custom' and "store_domain"."status" = 'active'), array(select distinct "page"."handle" from "page" where "page"."published_at" is not null and "page"."handle" = any($1))"#,
        &[&POLICY_TYPES.to_vec()],
    )
    .await?
    .ok_or_else(|| super::Out::Fallback("no facts row".into()))?;
    let published: Vec<String> = facts.get(2);
    let ses = matches!(super::settings_reads::parse_notifications(notifications.as_ref()).get("enabled"), Some(super::zodish::J::Arr(a)) if a.iter().any(|x| x.as_str() == Some("ses")));
    let items = [
        ("store", store_done),
        ("payments", super::payment_settings::payments_chosen(payments.as_ref())),
        ("shipping", facts.get::<_, bool>(0)),
        ("taxes", filled(&r.get::<_, Option<String>>(3).unwrap_or_default())),
        ("domain", facts.get::<_, bool>(1)),
        ("notifications", ses),
        ("policies", POLICY_TYPES.iter().all(|t| published.iter().any(|p| p == t))),
    ];
    Ok(setup_progress(&items, after))
}
