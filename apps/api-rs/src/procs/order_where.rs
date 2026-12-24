//! The Orders list's where clause: `orderListWhere` (services/order-list-where.ts) and the tab
//! filters (`viewFilter`, services/order-views.ts), with the core fragments (`paymentFinished`,
//! `notTestOrder`, `countsAsOrder`, `newMoney`) as Drizzle renders them (`tools/frag.ts`).
use super::input::{enum_item, str_item, uuid_item};
use super::{In, R};
use chrono::{DateTime, Utc};
use tokio_postgres::types::ToSql;

pub type P = Box<dyn ToSql + Sync + Send>;

/// SQL text with numbered parameters.
#[derive(Default)]
pub struct Sql {
    pub params: Vec<P>,
}

impl Sql {
    /// The placeholder for a new parameter.
    pub fn p<T: ToSql + Sync + Send + 'static>(&mut self, v: T) -> String {
        self.params.push(Box::new(v));
        format!("${}", self.params.len())
    }
    pub fn refs(&self) -> Vec<&(dyn ToSql + Sync)> {
        self.params.iter().map(|b| b.as_ref() as &(dyn ToSql + Sync)).collect()
    }
}

pub const PAYMENT_NOT_FINISHED: &str = r#"("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled'))"#;
pub fn payment_finished() -> String {
    format!("not {PAYMENT_NOT_FINISHED}")
}
pub const COUNTS_AS_ORDER: &str =
    r#"("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")"#;
pub fn not_test_order() -> String {
    format!(r#"("order"."is_test" = false and {})"#, payment_finished())
}
pub const NEW_MONEY: &str = r#"(case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)"#;
pub const ON_HOLD: &str = r#"exists (select 1 from "fulfillment_order" where "fulfillment_order"."order_id" = "order"."id" and "fulfillment_order"."held_at" is not null and "fulfillment_order"."status" in ('open', 'on_hold'))"#;
pub const NOT_DRAFT: &str = r#""order"."status" <> 'draft'"#;
pub const UNPAID: &[&str] = &["unpaid", "authorized", "partially_paid"];
const NOT_ARCHIVED: &str = r#""order"."archived_at" is null"#;

pub const ORDER_VIEWS: &[&str] = &[
    "all", "unpaid", "unfulfilled", "pending_upi", "balance_due", "completed", "cancelled",
    "payment_not_finished", "archived",
];
pub const PAYMENT_STATUSES: &[&str] = &[
    "unpaid", "authorized", "partially_paid", "paid", "partially_refunded", "refunded", "refund_needed",
];
pub const FULFILLMENT_STATUSES: &[&str] = &[
    "unfulfilled", "partially_fulfilled", "fulfilled", "shipped", "partially_delivered", "delivered", "returned",
];
pub const CHANNELS: &[&str] = &[
    "direct", "organic_search", "paid_search", "social", "paid_social", "email", "whatsapp", "sms",
    "ai_assistant", "referral", "affiliate", "other_paid", "untracked",
];
pub const RETURN_FILTERS: &[&str] = &["none", "requested", "in_progress", "done", "declined"];
const SEARCH_MAX: usize = 200;

/// `viewFilter(view)`; None is "no condition" (Drizzle's undefined).
pub fn view_filter(view: &str) -> Option<String> {
    let pf = payment_finished();
    let tab = match view {
        "archived" => return Some(r#""order"."archived_at" is not null"#.into()),
        "unpaid" => Some(format!(
            r#"("order"."status" = 'open' and "order"."payment_status" in ('unpaid', 'authorized', 'partially_paid') and {pf})"#
        )),
        "unfulfilled" => Some(format!(
            r#"("order"."status" = 'open' and "order"."fulfillment_status" in ('unfulfilled', 'partially_fulfilled') and {pf})"#
        )),
        "pending_upi" => Some(
            r#"("order"."status" = 'open' and "order"."checkout_paid_at" is null and "order"."payment_method" = 'manual' and "order"."imported_from" is null)"#.into(),
        ),
        "balance_due" => Some(
            r#"("order"."balance_due_paise" > 0 and "order"."balance_paid_at" is null and "order"."imported_from" is null and "order"."status" <> 'cancelled')"#.into(),
        ),
        "completed" => Some(r#""order"."status" = 'completed'"#.into()),
        "cancelled" => return Some(format!(r#"("order"."status" = 'cancelled' and {pf})"#)),
        "payment_not_finished" => Some(PAYMENT_NOT_FINISHED.into()),
        _ => None,
    };
    Some(match tab {
        Some(t) => format!("({NOT_ARCHIVED} and {t})"),
        None => NOT_ARCHIVED.into(),
    })
}

/// `pendingUpiTile()`.
pub fn pending_upi_tile() -> String {
    format!(
        r#"({} or ("order"."status" = 'draft' and "order"."draft_source" = 'checkout' and "order"."draft_expired_at" is null and "order"."payment_method" = 'manual'))"#,
        view_filter("pending_upi").unwrap_or_default()
    )
}

/// The list's filter input (`listFilters`, plus `status` from `listPageInput`).
#[derive(Default, Clone)]
pub struct Filters {
    pub search: Option<String>,
    pub view: Option<String>,
    pub status: Option<String>,
    pub payment_status: Vec<String>,
    pub payment_pending: bool,
    pub fulfillment_status: Vec<String>,
    pub on_hold: bool,
    pub placed_from: Option<DateTime<Utc>>,
    pub placed_to: Option<DateTime<Utc>>,
    pub payment_method: Option<String>,
    pub destination: Option<String>,
    pub courier: Option<String>,
    pub product: Option<String>,
    pub tags: Vec<String>,
    pub channels: Vec<String>,
    pub total_min: Option<i64>,
    pub total_max: Option<i64>,
    pub discount_codes: Vec<String>,
    pub return_status: Vec<String>,
    pub collection_ids: Vec<String>,
    pub product_ids: Vec<String>,
    pub variant_ids: Vec<String>,
    pub exclude_products: bool,
}

/// `new Date(iso)`: milliseconds kept, the rest dropped.
pub fn js_date(s: &str) -> Option<DateTime<Utc>> {
    let d = DateTime::parse_from_rfc3339(s)
        .ok()
        .or_else(|| DateTime::parse_from_rfc3339(&s.replace('Z', ":00Z")).ok())?
        .with_timezone(&Utc);
    use chrono::Timelike;
    d.with_nanosecond(d.timestamp_subsec_millis() * 1_000_000)
}

impl Filters {
    pub fn read(i: &In, with_status: bool) -> R<Filters> {
        let date = |k: &str| -> R<Option<DateTime<Utc>>> {
            match i.opt_iso(k)? {
                None => Ok(None),
                Some(s) => js_date(&s).map(Some).ok_or_else(|| super::bad_input(k)),
            }
        };
        Ok(Filters {
            // An empty search is falsy in TS: no search at all.
            search: i.opt_str("search", 0, SEARCH_MAX)?.filter(|s| !s.is_empty()),
            view: i.opt_enum("view", ORDER_VIEWS)?,
            status: if with_status { i.opt_enum("status", &["open", "completed", "cancelled"])? } else { None },
            payment_status: i.opt_arr("paymentStatus", 0, 10, enum_item(PAYMENT_STATUSES))?.unwrap_or_default(),
            payment_pending: i.opt_bool("paymentPending")?.unwrap_or(false),
            fulfillment_status: i
                .opt_arr("fulfillmentStatus", 0, 10, enum_item(FULFILLMENT_STATUSES))?
                .unwrap_or_default(),
            on_hold: i.opt_bool("onHold")?.unwrap_or(false),
            placed_from: date("placedFrom")?,
            placed_to: date("placedTo")?,
            payment_method: i.opt_enum("paymentMethod", &["cod", "prepaid"])?,
            destination: i.opt_enum("destination", &["india", "international"])?,
            courier: i.opt_str("courier", 1, 60)?,
            product: i.opt_str("product", 1, SEARCH_MAX)?,
            tags: i.opt_arr("tags", 0, 50, str_item(1, 40))?.unwrap_or_default(),
            channels: i.opt_arr("channels", 0, CHANNELS.len(), enum_item(CHANNELS))?.unwrap_or_default(),
            total_min: i.opt_int("totalMinPaise", 0, i32::MAX as i64)?,
            total_max: i.opt_int("totalMaxPaise", 0, i32::MAX as i64)?,
            discount_codes: i.opt_arr("discountCodes", 0, 50, str_item(1, 60))?.unwrap_or_default(),
            return_status: i
                .opt_arr("returnStatus", 0, RETURN_FILTERS.len(), enum_item(RETURN_FILTERS))?
                .unwrap_or_default(),
            collection_ids: i.opt_arr("collectionIds", 0, 50, uuid_item)?.unwrap_or_default(),
            product_ids: i.opt_arr("productIds", 0, 100, uuid_item)?.unwrap_or_default(),
            variant_ids: i.opt_arr("variantIds", 0, 100, uuid_item)?.unwrap_or_default(),
            exclude_products: i.opt_bool("excludeProducts")?.unwrap_or(false),
        })
    }
}

fn escape_like(q: &str) -> String {
    let mut out = String::with_capacity(q.len());
    for c in q.chars() {
        if matches!(c, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Drizzle's `or(...)` / `and(...)`: undefined parts dropped, none left is undefined, one part
/// alone is that part, several are wrapped in parentheses.
fn join(parts: Vec<String>, op: &str) -> Option<String> {
    match parts.len() {
        0 => None,
        1 => parts.into_iter().next(),
        _ => Some(format!("({})", parts.join(&format!(" {op} ")))),
    }
}

fn has_product_line(s: &mut Sql, text: &str) -> String {
    let pattern = format!("%{}%", escape_like(text));
    let a = s.p(pattern.clone());
    let b = s.p(pattern.clone());
    let c = s.p(pattern);
    format!(
        r#"exists (select 1 from "order_line" ol left join "variant" v on v.id = ol.variant_id where ol.order_id = "order"."id" and (ol.title ilike {a} or ol.variant_title ilike {b} or v.sku ilike {c}))"#
    )
}

fn searches_order_details(s: &mut Sql, text: &str) -> String {
    let t = text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let pattern = format!("%{}%", escape_like(t));
    let digits: String = text.chars().filter(|c| c.is_ascii_digit()).collect();
    let phone_like = (digits.len() >= 6).then(|| format!("%{digits}%"));
    let a = s.p(pattern.clone());
    let b = s.p(pattern.clone());
    let c = s.p(pattern);
    let address_phone = match &phone_like {
        Some(pl) => format!(r#"regexp_replace(a.phone, '\D', '', 'g') like {}"#, s.p(pl.clone())),
        None => "false".into(),
    };
    let mut parts = vec![format!(
        r#"exists (select 1 from "address" a where a.id = "order"."shipping_address_id" and (a.name ilike {a} or a.city ilike {b} or a.pincode ilike {c} or {address_phone}))"#
    )];
    if let Some(pl) = phone_like {
        parts.push(format!(
            r#"regexp_replace(coalesce("order"."phone", ''), '\D', '', 'g') like {}"#,
            s.p(pl)
        ));
    }
    parts.push(has_product_line(s, t));
    join(parts, "or").unwrap_or_default()
}

fn order_number_from_search(search: &str) -> Option<i32> {
    let re = regex::Regex::new(r"^#?(\d{1,9})$").expect("re");
    let t = search.trim();
    re.captures(t).and_then(|c| c[1].parse().ok())
}

fn payment_where(s: &mut Sql, statuses: &[String], pending: bool) -> Option<String> {
    if statuses.is_empty() && !pending {
        return None;
    }
    let unpaid: Vec<String> = statuses.iter().filter(|x| UNPAID.contains(&x.as_str())).cloned().collect();
    let settled: Vec<String> = statuses.iter().filter(|x| !UNPAID.contains(&x.as_str())).cloned().collect();
    let mut parts = vec![];
    if !settled.is_empty() {
        let ph: Vec<String> = settled.iter().map(|v| s.p(v.clone())).collect();
        parts.push(format!(r#""order"."payment_status" in ({})"#, ph.join(", ")));
    }
    if !unpaid.is_empty() {
        let open = s.p("open".to_string());
        let ph: Vec<String> = unpaid.iter().map(|v| s.p(v.clone())).collect();
        parts.push(format!(
            r#"("order"."status" = {open} and "order"."payment_status" in ({}) and {})"#,
            ph.join(", "),
            payment_finished()
        ));
    }
    if pending {
        let open = s.p("open".to_string());
        let manual = s.p("manual".to_string());
        parts.push(format!(
            r#"("order"."status" = {open} and ({PAYMENT_NOT_FINISHED} or ("order"."checkout_paid_at" is null and "order"."payment_method" = {manual} and "order"."imported_from" is null)))"#
        ));
    }
    join(parts, "or")
}

/// `orderListWhere(input)`. With `customer` joined as `"customer"` when there is a search.
pub fn order_list_where(s: &mut Sql, f: &Filters) -> String {
    let mut parts: Vec<String> = vec![NOT_DRAFT.into()];
    let view = match (&f.view, &f.search) {
        (Some(v), _) => view_filter(v),
        (None, Some(_)) => None,
        (None, None) => view_filter("all"),
    };
    parts.extend(view);
    if let Some(q) = &f.search {
        let by_number = order_number_from_search(q);
        let a = s.p(format!("%{q}%"));
        let b = s.p(format!("%{q}%"));
        let mut or = vec![format!(r#""order"."email" ilike {a}"#), format!(r#""customer"."name" ilike {b}"#)];
        if let Some(n) = by_number {
            or.push(format!(r#""order"."number" = {}"#, s.p(n)));
        }
        or.push(searches_order_details(s, q));
        parts.extend(join(or, "or"));
    }
    if let Some(st) = &f.status {
        parts.push(format!(r#""order"."status" = {}"#, s.p(st.clone())));
    }
    parts.extend(payment_where(s, &f.payment_status, f.payment_pending));
    if !f.fulfillment_status.is_empty() {
        let ph: Vec<String> = f.fulfillment_status.iter().map(|v| s.p(v.clone())).collect();
        parts.push(format!(r#""order"."fulfillment_status" in ({})"#, ph.join(", ")));
    }
    if f.on_hold {
        parts.push(ON_HOLD.into());
    }
    if let Some(d) = f.placed_from {
        parts.push(format!(r#""order"."placed_at" >= {}"#, s.p(d)));
    }
    if let Some(d) = f.placed_to {
        parts.push(format!(r#""order"."placed_at" < {}"#, s.p(d)));
    }
    match f.payment_method.as_deref() {
        Some("cod") => parts.push(format!(r#""order"."payment_method" = {}"#, s.p("cod".to_string()))),
        Some("prepaid") => parts.push(format!(r#""order"."payment_method" <> {}"#, s.p("cod".to_string()))),
        _ => {}
    }
    if let Some(d) = &f.destination {
        let abroad = r#"exists (select 1 from "address" a where a.id = "order"."shipping_address_id" and upper(a.country) <> 'IN')"#;
        parts.push(if d == "international" { abroad.into() } else { format!("not {abroad}") });
    }
    if let Some(c) = &f.courier {
        parts.push(format!(
            r#"exists (select 1 from "shipment" s where s.order_id = "order"."id" and s.provider = {})"#,
            s.p(c.clone())
        ));
    }
    if let Some(p) = &f.product {
        let x = has_product_line(s, p);
        parts.push(x);
    }
    if !f.tags.is_empty() {
        parts.push(format!(r#""order"."tags" && {}::text[]"#, s.p(f.tags.clone())));
    }
    if !f.channels.is_empty() {
        let named: Vec<String> = f.channels.iter().filter(|c| *c != "untracked").cloned().collect();
        let mut or = vec![];
        if f.channels.iter().any(|c| c == "untracked") {
            or.push(r#""order"."attribution"->>'channel' is null"#.to_string());
        }
        if !named.is_empty() {
            or.push(format!(r#""order"."attribution"->>'channel' = any({}::text[])"#, s.p(named)));
        }
        parts.extend(join(or, "or"));
    }
    if let Some(n) = f.total_min {
        parts.push(format!(r#""order"."total_paise" >= {}"#, s.p(n as i32)));
    }
    if let Some(n) = f.total_max {
        parts.push(format!(r#""order"."total_paise" <= {}"#, s.p(n as i32)));
    }
    if !f.discount_codes.is_empty() {
        let up: Vec<String> = f.discount_codes.iter().map(|c| js_upper(c)).collect();
        parts.push(format!(r#"upper("order"."discount_code") = any({}::text[])"#, s.p(up)));
    }
    if !f.return_status.is_empty() {
        let statuses: Vec<String> = f
            .return_status
            .iter()
            .flat_map(|p| match p.as_str() {
                "requested" => vec!["requested"],
                "in_progress" => vec!["approved", "in_transit", "received"],
                "done" => vec!["resolved"],
                "declined" => vec!["rejected", "cancelled"],
                _ => vec![],
            })
            .map(String::from)
            .collect();
        let has = |extra: &str| {
            format!(r#"exists (select 1 from "return_request" rr where rr.order_id = "order"."id" and rr.kind = 'return'{extra})"#)
        };
        let mut or = vec![];
        if f.return_status.iter().any(|p| p == "none") {
            or.push(format!("not {}", has("")));
        }
        if !statuses.is_empty() {
            let ph = s.p(statuses);
            or.push(has(&format!(" and rr.status = any({ph}::text[])")));
        }
        parts.extend(join(or, "or"));
    }
    if !f.collection_ids.is_empty() {
        let ids: Vec<uuid::Uuid> = f.collection_ids.iter().filter_map(|x| x.parse().ok()).collect();
        parts.push(format!(
            r#"exists (select 1 from "order_line" ol join "variant" v on v.id = ol.variant_id join "collection_product" cp on cp.product_id = v.product_id where ol.order_id = "order"."id" and cp.collection_id = any({}::uuid[]))"#,
            s.p(ids)
        ));
    }
    if !f.product_ids.is_empty() || !f.variant_ids.is_empty() {
        let mut or = vec![];
        if !f.variant_ids.is_empty() {
            let ids: Vec<uuid::Uuid> = f.variant_ids.iter().filter_map(|x| x.parse().ok()).collect();
            or.push(format!("ol.variant_id = any({}::uuid[])", s.p(ids)));
        }
        if !f.product_ids.is_empty() {
            let ids: Vec<uuid::Uuid> = f.product_ids.iter().filter_map(|x| x.parse().ok()).collect();
            or.push(format!("v.product_id = any({}::uuid[])", s.p(ids)));
        }
        let m = join(or, "or").unwrap_or_else(|| "false".into());
        let line = format!(
            r#"exists (select 1 from "order_line" ol join "variant" v on v.id = ol.variant_id where ol.order_id = "order"."id" and {m})"#
        );
        parts.push(if f.exclude_products { format!("not {line}") } else { line });
    }
    join(parts, "and").unwrap_or_else(|| "true".into())
}

/// JS `toUpperCase` (full Unicode mapping; Rust's `to_uppercase` matches it).
fn js_upper(s: &str) -> String {
    s.to_uppercase()
}
