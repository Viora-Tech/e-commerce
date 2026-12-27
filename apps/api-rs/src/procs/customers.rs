//! Customers reads: `customers.stats`, `customers.tags` (services/customer.service.ts).
use super::{db_err, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, FixedOffset, TimeZone, Utc};

/// `startOfIstDay(now, daysAgo)`.
fn ist_day_start(days_ago: i64) -> chrono::DateTime<Utc> {
    let ist = FixedOffset::east_opt(5 * 3600 + 1800).expect("ist");
    let wall = Utc::now().with_timezone(&ist).date_naive();
    let midnight = ist.from_local_datetime(&wall.and_hms_opt(0, 0, 0).expect("m")).single().expect("m");
    midnight.with_timezone(&Utc) - Duration::days(days_ago)
}

/// core `allCustomersSpentSql()`, as Drizzle renders it.
const ALL_CUSTOMERS_SPENT: &str = r#"(select coalesce(sum(greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))), 0)::bigint from "order" o
    where o.customer_id is not null and o.status <> 'draft' and not o.is_test)"#;

pub async fn stats(ctx: &Ctx<'_>) -> R<V> {
    let month_ago = Utc::now() - Duration::days(30);
    let week = ist_day_start(6);
    let prev = ist_day_start(13);
    let q = format!(
        r#"select count(*),
          count(*) filter (where "customer"."created_at" < $1)::int,
          count(*) filter (where "customer"."created_at" >= $2)::int,
          count(*) filter (where "customer"."created_at" >= $1)::int,
          count(*) filter (where "customer"."created_at" >= $3 and "customer"."created_at" < $1)::int,
          (select count(*)::int from (
            select 1 from "order" o where o.customer_id is not null and o.status <> 'draft' and not o.is_test
            group by o.customer_id having count(*) > 1) r),
          count(*) filter (where "customer"."accepts_marketing")::int,
          coalesce(round({ALL_CUSTOMERS_SPENT}::numeric / nullif(count(*), 0)), 0)::int
        from "customer" where "customer"."merged_into_id" is null"#
    );
    let r = ctx.tx.query_one(&q, &[&week, &month_ago, &prev]).await.map_err(db_err)?;
    Ok(V::obj()
        .set("total", r.get::<_, i64>(0))
        .set("totalPrevious", r.get::<_, i32>(1))
        .set("newThisMonth", r.get::<_, i32>(2))
        .set("newLast7", r.get::<_, i32>(3))
        .set("newPrevious7", r.get::<_, i32>(4))
        .set("returning", r.get::<_, i32>(5))
        .set("marketing", r.get::<_, i32>(6))
        .set("averageLifetimePaise", r.get::<_, i32>(7))
        .build())
}

/// `customerTags`: distinct tags, sorted like JS `Array.prototype.sort` (UTF-16 code units).
pub async fn tags(ctx: &Ctx<'_>) -> R<V> {
    let rows = ctx
        .tx
        .query(r#"select distinct unnest("customer"."tags") from "customer""#, &[])
        .await
        .map_err(db_err)?;
    let mut tags: Vec<Option<String>> = rows.iter().map(|r| r.get(0)).collect();
    // JS sort puts undefined last; a null tag (never written) would come back as null.
    tags.sort_by(|a, b| match (a, b) {
        (Some(a), Some(b)) => a.encode_utf16().cmp(b.encode_utf16()),
        (None, None) => std::cmp::Ordering::Equal,
        (None, _) => std::cmp::Ordering::Greater,
        (_, None) => std::cmp::Ordering::Less,
    });
    Ok(V::A(tags.into_iter().map(V::from).collect()))
}

// ---- customers.list (listCustomers) -------------------------------------------------------

use super::input::{str_item, uuid_item};
use super::order_where::Sql;
use super::{bad_input, cell, In};

const SEARCH_MAX: usize = 200;
const PAGE_SIZE_MAX: i64 = 100;

/// core `customerSpentSql(c.id)`, as Drizzle renders it.
const SPENT: &str = r#"(select coalesce(sum(greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))), 0)::int from "order" o
    where o.customer_id = c.id and o.status <> 'draft' and not o.is_test)"#;
const ORDER_COUNT: &str = r#"(
  select count(*)::int from "order" o
  where o.customer_id = c.id and o.status <> 'draft' and not o.is_test)"#;
const LAST_ORDER: &str = r#"(
  select max(o.placed_at) from "order" o
  where o.customer_id = c.id and o.status <> 'draft' and not o.is_test)"#;
const STATE: &str = r#"("c"."default_address" ->> 'stateCode')"#;
const HAS_GSTIN: &str = r#"(coalesce(btrim("c"."gstin"), '') <> '')"#;

/// `FiltersSchema` + the list's keys, read like Zod.
struct CustomerQuery {
    search: Option<String>,
    ids: Option<Vec<uuid::Uuid>>,
    segment: Option<String>,
    state_code: Option<String>,
    min_spent: Option<i64>,
    max_spent: Option<i64>,
    min_orders: Option<i64>,
    max_orders: Option<i64>,
    accepts_marketing: Option<bool>,
    tag: Option<String>,
    business: Option<bool>,
    state_codes: Option<Vec<String>>,
    tags: Option<Vec<String>>,
    accepts_sms: Option<bool>,
    accepts_whatsapp: Option<bool>,
    created_from: Option<String>,
    created_to: Option<String>,
    last_order_from: Option<String>,
    last_order_to: Option<String>,
}

fn read_query(i: &In) -> R<CustomerQuery> {
    let big = i64::MAX / 2;
    // z.string().trim().length(2): exactly 2 UTF-16 units after the trim.
    let ids = match i.opt_arr("ids", 0, PAGE_SIZE_MAX as usize, uuid_item)? {
        None => None,
        Some(v) => Some(
            v.iter()
                .map(|s| uuid::Uuid::parse_str(s).map_err(|_| bad_input("ids")))
                .collect::<R<Vec<_>>>()?,
        ),
    };
    Ok(CustomerQuery {
        search: i.opt_str("search", 0, SEARCH_MAX)?,
        ids,
        segment: i.opt_enum("segment", &["new", "returning", "subscribed"])?,
        state_code: i.opt_str("stateCode", 2, 2)?,
        min_spent: i.opt_int("minSpentPaise", 0, big)?,
        max_spent: i.opt_int("maxSpentPaise", 0, big)?,
        min_orders: i.opt_int("minOrders", 0, big)?,
        accepts_marketing: i.opt_bool("acceptsMarketing")?,
        tag: i.opt_str("tag", 1, 40)?,
        business: i.opt_bool("business")?,
        state_codes: i.opt_arr("stateCodes", 0, 40, str_item(2, 2))?,
        tags: i.opt_arr("tags", 0, 50, str_item(1, 40))?,
        max_orders: i.opt_int("maxOrders", 0, big)?,
        accepts_sms: i.opt_bool("acceptsSms")?,
        accepts_whatsapp: i.opt_bool("acceptsWhatsapp")?,
        created_from: i.opt_iso("createdFrom")?,
        created_to: i.opt_iso("createdTo")?,
        last_order_from: i.opt_iso("lastOrderFrom")?,
        last_order_to: i.opt_iso("lastOrderTo")?,
    })
}

/// `filterWhere` (services/customer.service.ts).
fn filter_where(s: &mut Sql, q: &CustomerQuery, secret: &str) -> R<String> {
    // Integer params compare with int columns: postgres-js sends any number, Postgres refuses one
    // past int4 (a 500 in TS); leave those to TS.
    let int = |n: i64| i32::try_from(n).map_err(|_| bad_input("number past int4"));
    let mut parts: Vec<String> = vec![r#""c"."merged_into_id" is null"#.into()];
    if let Some(ids) = &q.ids {
        if ids.is_empty() {
            parts.push("false".into());
        } else {
            parts.push(format!(r#""c"."id" = any({})"#, s.p(ids.clone())));
        }
    }
    if let Some(search) = q.search.as_deref().filter(|x| !x.is_empty()) {
        let like = format!("%{search}%");
        let mut or = vec![
            format!(r#""c"."name" ilike {}"#, s.p(like.clone())),
            format!(r#""c"."email" ilike {}"#, s.p(like)),
        ];
        let digits = crate::crypto::phone_digits(search);
        if digits.len() >= 4 {
            or.push(format!(
                r#""c"."phone_index" = {}"#,
                s.p(crate::crypto::phone_blind_index(&digits, secret))
            ));
        }
        parts.push(format!("({})", or.join(" or ")));
    }
    match q.segment.as_deref() {
        Some("new") => {
            let month_ago = Utc::now() - Duration::days(30);
            parts.push(format!(r#""c"."created_at" >= {}"#, s.p(month_ago)));
        }
        Some("returning") => parts.push(format!("{ORDER_COUNT} > 1")),
        Some("subscribed") => parts.push(r#""c"."accepts_marketing" = true"#.into()),
        _ => {}
    }
    if let Some(sc) = q.state_code.as_deref().filter(|x| !x.is_empty()) {
        parts.push(format!("upper({STATE}) = {}", s.p(js_upper(sc))));
    }
    if let Some(n) = q.min_spent {
        parts.push(format!("{SPENT} >= {}", s.p(int(n)?)));
    }
    if let Some(n) = q.max_spent {
        parts.push(format!("{SPENT} <= {}", s.p(int(n)?)));
    }
    if let Some(n) = q.min_orders {
        parts.push(format!("{ORDER_COUNT} >= {}", s.p(int(n)?)));
    }
    if let Some(b) = q.accepts_marketing {
        parts.push(format!(r#""c"."accepts_marketing" = {}"#, s.p(b)));
    }
    if let Some(t) = q.tag.as_deref().filter(|x| !x.is_empty()) {
        parts.push(format!(r#""c"."tags" @> array[{}]::text[]"#, s.p(t.to_string())));
    }
    match q.business {
        Some(true) => parts.push(HAS_GSTIN.into()),
        Some(false) => parts.push(format!("not {HAS_GSTIN}")),
        None => {}
    }
    if let Some(codes) = q.state_codes.as_ref().filter(|v| !v.is_empty()) {
        let up: Vec<String> = codes.iter().map(|c| js_upper(c)).collect();
        parts.push(format!("upper({STATE}) = any({}::text[])", s.p(up)));
    }
    if let Some(tags) = q.tags.as_ref().filter(|v| !v.is_empty()) {
        parts.push(format!(r#""c"."tags" && {}::text[]"#, s.p(tags.clone())));
    }
    if let Some(n) = q.max_orders {
        parts.push(format!("{ORDER_COUNT} <= {}", s.p(int(n)?)));
    }
    if let Some(b) = q.accepts_sms {
        parts.push(format!(r#""c"."accepts_sms" = {}"#, s.p(b)));
    }
    if let Some(b) = q.accepts_whatsapp {
        parts.push(format!(r#""c"."accepts_whatsapp" = {}"#, s.p(b)));
    }
    let ts = |x: &str| super::order_where::js_date(x).ok_or_else(|| bad_input("date"));
    if let Some(x) = q.created_from.as_deref() {
        parts.push(format!(r#""c"."created_at" >= {}"#, s.p(ts(x)?)));
    }
    if let Some(x) = q.created_to.as_deref() {
        parts.push(format!(r#""c"."created_at" < {}"#, s.p(ts(x)?)));
    }
    if let Some(x) = &q.last_order_from {
        parts.push(format!("{LAST_ORDER} >= {}::text::timestamptz", s.p(x.clone())));
    }
    if let Some(x) = &q.last_order_to {
        parts.push(format!("{LAST_ORDER} < {}::text::timestamptz", s.p(x.clone())));
    }
    Ok(parts.join(" and "))
}

/// JS `toUpperCase` for the two-letter codes (ASCII is what reaches it in practice; Unicode
/// upper-casing via Rust's `to_uppercase` matches JS for the rest).
fn js_upper(s: &str) -> String {
    s.to_uppercase()
}

/// `customers.export` (`listAllCustomers`): every customer the filters match, newest first, in
/// the list's row shape. FiltersSchema has no `ids`/paging/sort (Zod strips them).
pub async fn export(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let mut q = read_query(&i)?;
    q.ids = None;
    let Some(secret) = ctx.keys.current.as_deref() else {
        return Err(bad_input("no SETTINGS_SECRET"));
    };
    let mut s = Sql::default();
    let w = filter_where(&mut s, &q, secret)?;
    super::heavy::heavy(ctx, "export").await?;
    // rust-api-ok: the filter is built from fixed fragments with placeholders, like customers.list.
    let rows = ctx.tx.query(&format!(
        // rust-api-ok: the filter is built from fixed fragments with placeholders, like customers.list; every match, like TS.
        r#"select "c"."id", "c"."name", "c"."email", "c"."phone", ("c"."default_address" ->> 'city'),
             {STATE}, "c"."tags", "c"."accepts_marketing", {HAS_GSTIN}, {ORDER_COUNT}, {SPENT},
             {LAST_ORDER}::text, "c"."created_at"
           from "customer" "c" where {w} order by "c"."created_at" desc"#
    ), &s.refs()).await.map_err(db_err)?;
    let mut items = Vec::with_capacity(rows.len());
    for r in &rows {
        let phone = crate::crypto::decrypt_phone(r.get(3), ctx.keys).map_err(bad_input)?;
        items.push(
            V::obj()
                .set("id", cell(r, 0))
                .set("name", cell(r, 1))
                .set("email", cell(r, 2))
                .set("phone", phone)
                .set("city", cell(r, 4))
                .set("stateCode", cell(r, 5))
                .set("tags", cell(r, 6))
                .set("acceptsMarketing", cell(r, 7))
                .set("hasGstin", cell(r, 8))
                .set("orderCount", cell(r, 9))
                .set("spentPaise", cell(r, 10))
                .set("lastOrderAt", cell(r, 11))
                .set("createdAt", cell(r, 12))
                .build(),
        );
    }
    Ok(V::A(items))
}

pub async fn list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let q = read_query(&i)?;
    let page = i.opt_int("page", 1, i64::MAX / 2)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, PAGE_SIZE_MAX)?.unwrap_or(25);
    let sort = i.opt_enum("sort", &["recent", "name", "orders", "spent"])?;
    let Some(secret) = ctx.keys.current.as_deref() else {
        return Err(bad_input("no SETTINGS_SECRET"));
    };
    let mut s = Sql::default();
    let w = filter_where(&mut s, &q, secret)?;
    let total: i64 = ctx
        .tx
        .query_one(&format!(r#"select count(*) from "customer" "c" where {w}"#), &s.refs())
        .await
        .map_err(db_err)?
        .get(0);
    let order_by = match sort.as_deref().unwrap_or("recent") {
        "name" => r#""c"."name" asc, "c"."email" asc"#.to_string(),
        "orders" => format!(r#"{ORDER_COUNT} desc, "c"."created_at" desc"#),
        "spent" => format!(r#"{SPENT} desc, "c"."created_at" desc"#),
        _ => r#""c"."created_at" desc"#.to_string(),
    };
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let rows = ctx
        .tx
        .query(
            &format!(
                r#"select "c"."id", "c"."name", "c"."email", "c"."phone", ("c"."default_address" ->> 'city'),
                     {STATE}, "c"."tags", "c"."accepts_marketing", {HAS_GSTIN}, {ORDER_COUNT}, {SPENT},
                     {LAST_ORDER}::text, "c"."created_at"
                   from "customer" "c" where {w} order by {order_by} limit {lim} offset {off}"#
            ),
            &s.refs(),
        )
        .await
        .map_err(db_err)?;
    let mut items = Vec::with_capacity(rows.len());
    for r in &rows {
        let phone = crate::crypto::decrypt_phone(r.get(3), ctx.keys).map_err(bad_input)?;
        items.push(
            V::obj()
                .set("id", cell(r, 0))
                .set("name", cell(r, 1))
                .set("email", cell(r, 2))
                .set("phone", phone)
                .set("city", cell(r, 4))
                .set("stateCode", cell(r, 5))
                .set("tags", cell(r, 6))
                .set("acceptsMarketing", cell(r, 7))
                .set("hasGstin", cell(r, 8))
                .set("orderCount", cell(r, 9))
                .set("spentPaise", cell(r, 10))
                .set("lastOrderAt", cell(r, 11))
                .set("createdAt", cell(r, 12))
                .build(),
        );
    }
    Ok(V::obj().set("items", V::A(items)).set("total", total).build())
}

// ---- customers.get (getCustomer + listAddresses + suggestContactPhone) ----------------------

/// The row as an object: `keys[i]` is column i's TS name.
fn row_obj(r: &tokio_postgres::Row, keys: &[&str]) -> V {
    V::O(keys.iter().enumerate().map(|(i, k)| (k.to_string(), cell(r, i))).collect())
}

/// `customer` columns in schema order (`tools/cols.ts customer`), phone_index left out as TS
/// drops it; phone is decrypted separately.
pub(super) const CUSTOMER_COLS: &[(&str, &str)] = &[
    ("id", "id"),
    ("storeId", "store_id"),
    ("email", "email"),
    ("phone", "phone"),
    ("phoneVerifiedAt", "phone_verified_at"),
    ("name", "name"),
    ("gstin", "gstin"),
    ("businessName", "business_name"),
    ("birthday", "birthday"),
    ("defaultAddress", "default_address"),
    ("tags", "tags"),
    ("note", "note"),
    ("acceptsMarketing", "accepts_marketing"),
    ("acceptsWhatsapp", "accepts_whatsapp"),
    ("acceptsSms", "accepts_sms"),
    ("marketingConsentAt", "marketing_consent_at"),
    ("marketingConsentSource", "marketing_consent_source"),
    ("unsubscribedAt", "unsubscribed_at"),
    ("anonymisedAt", "anonymised_at"),
    ("mergedIntoId", "merged_into_id"),
    ("companyId", "company_id"),
    ("claimsBlockedAt", "claims_blocked_at"),
    ("claimsBlockedBy", "claims_blocked_by"),
    ("createdAt", "created_at"),
    ("updatedAt", "updated_at"),
];

/// `normaliseMobile`: a 10-digit Indian mobile, or None.
pub(super) fn normalise_mobile(raw: &str) -> Option<String> {
    let digits = crate::crypto::phone_digits(raw);
    let local = if digits.len() == 12 && digits.starts_with("91") { &digits[2..] } else { &digits[..] };
    let t = if local.len() == 11 && local.starts_with('0') { &local[1..] } else { local };
    let ok = t.len() == 10 && matches!(t.as_bytes()[0], b'6'..=b'9');
    ok.then(|| t.to_string())
}

/// `suggestContactPhone` (core customers/contact-phone.ts), for a customer whose phone is empty.
pub(super) async fn suggest_phone(ctx: &Ctx<'_>, id: uuid::Uuid, default_address: Option<&serde_json::Value>, secret: &str) -> R<V> {
    let latest = ctx
        .tx
        .query_opt(
            r#"select "order"."phone", "address"."phone" from "order"
               left join "address" on "address"."id" = "order"."shipping_address_id"
               where ("order"."customer_id" = $1 and "order"."status" <> 'draft')
               order by "order"."placed_at" desc limit 1"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let saved = ctx
        .tx
        .query_opt(
            r#"select "phone" from "customer_address" where "customer_address"."customer_id" = $1
               order by "customer_address"."is_default" desc, "customer_address"."updated_at" desc limit 1"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let la: Option<String> = latest.as_ref().and_then(|r| r.get(0));
    let ls: Option<String> = latest.as_ref().and_then(|r| r.get(1));
    let sv: Option<String> = saved.as_ref().and_then(|r| r.get(0));
    // `row.defaultAddress?.phone`: only a string is a candidate (`raw ? normaliseMobile(raw)`);
    // anything else truthy would throw in TS, so leave it to TS.
    let dp = match default_address.and_then(|d| d.get("phone")) {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(s)) => Some(s.clone()),
        Some(serde_json::Value::Bool(false)) => None,
        Some(_) => return Err(bad_input("defaultAddress.phone not text")),
    };
    let found = [(la, "order"), (ls, "order"), (sv, "address"), (dp, "address")]
        .into_iter()
        .find_map(|(raw, src)| raw.filter(|s| !s.is_empty()).and_then(|s| normalise_mobile(&s)).map(|p| (p, src)));
    let Some((phone, source)) = found else { return Ok(V::Null) };
    // `customerWithPhone(ctx, phone, secret, id)`: a 10-digit mobile is never "abroad".
    let forms = vec![phone.clone(), format!("91{phone}")];
    let idx: Vec<String> = forms.iter().map(|f| crate::crypto::phone_blind_index(f, secret)).collect();
    let plain = vec![phone.clone(), format!("91{phone}"), format!("+91{phone}"), format!("+91 {phone}")];
    let taken = ctx
        .tx
        .query_opt(
            r#"select "id" from "customer" where ("customer"."id" <> $1 and ("customer"."phone_index" = any($2)
                 or ("customer"."phone_index" is null and "customer"."phone" = any($3)))) limit 1"#,
            &[&id, &idx, &plain],
        )
        .await
        .map_err(db_err)?;
    Ok(V::obj()
        .set("phone", phone)
        .set("source", source)
        .set("takenBy", V::from(taken.map(|r| r.get::<_, uuid::Uuid>(0).to_string())))
        .build())
}

pub async fn get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id_s = i.uuid("id")?;
    let id = uuid::Uuid::parse_str(&id_s).map_err(|_| bad_input("id"))?;
    let Some(secret) = ctx.keys.current.as_deref() else {
        return Err(bad_input("no SETTINGS_SECRET"));
    };
    let cols: Vec<String> = CUSTOMER_COLS.iter().map(|(_, c)| format!(r#""{c}""#)).collect();
    let Some(raw) = ctx
        .tx
        .query_opt(&format!(r#"select {} from "customer" where "customer"."id" = $1"#, cols.join(", ")), &[&id])
        .await
        .map_err(db_err)?
    else {
        return Ok(V::Null);
    };
    let phone = crate::crypto::decrypt_phone(raw.get(3), ctx.keys).map_err(bad_input)?;
    let email: Option<String> = raw.get(2);
    let company_id: Option<uuid::Uuid> = raw.get(20);
    let default_address: Option<serde_json::Value> = raw.get(9);
    let tx = ctx.tx;
    let orders = tx
        .query(
            r#"select "id", "number", "status", "payment_status", "fulfillment_status", "payment_method", "total_paise", "placed_at", "is_test"
               from "order" where ("order"."customer_id" = $1 and "order"."status" <> 'draft') order by "order"."placed_at" desc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    // `row.email ?` : an empty email sends nothing.
    let sent = match email.as_deref().filter(|e| !e.is_empty()) {
        None => vec![],
        Some(e) => tx
            .query(
                r#"select "id", "channel", "template", "status", "order_id", "created_at" from "notification"
                   where "notification"."to" = $1 order by "notification"."created_at" desc limit $2"#,
                &[&e, &50i64],
            )
            .await
            .map_err(db_err)?,
    };
    let notes = tx
        .query(
            r#"select "id", "body", "author", "created_at" from "customer_note"
               where "customer_note"."customer_id" = $1 order by "customer_note"."created_at" desc limit $2"#,
            &[&id, &50i64],
        )
        .await
        .map_err(db_err)?;
    let cancels = tx
        .query(
            r#"select "order_note"."id", "order_note"."created_at", "order"."id", "order"."number", "order"."cancel_reason"
               from "order_note" inner join "order" on "order"."id" = "order_note"."order_id"
               where ("order"."customer_id" = $1 and "order"."status" = 'cancelled' and "order_note"."body" ilike 'Order cancelled.%')
               order by "order_note"."created_at" desc limit $2"#,
            &[&id, &30i64],
        )
        .await
        .map_err(db_err)?;
    let returns = tx
        .query(
            r#"select "return_request"."id", "return_request"."created_at", "order"."id", "order"."number", "return_request"."number", "return_request"."kind"
               from "return_request" inner join "order" on "order"."id" = "return_request"."order_id"
               where "order"."customer_id" = $1 order by "return_request"."created_at" desc limit $2"#,
            &[&id, &30i64],
        )
        .await
        .map_err(db_err)?;
    let refunds = tx
        .query(
            r#"select "refund"."id", "refund"."created_at", "order"."id", "order"."number", "refund"."amount_paise"
               from "refund" inner join "order" on "order"."id" = "refund"."order_id"
               where ("order"."customer_id" = $1 and "refund"."status" <> 'failed')
               order by "refund"."created_at" desc limit $2"#,
            &[&id, &30i64],
        )
        .await
        .map_err(db_err)?;
    let company = match company_id {
        None => V::Null,
        Some(_) => match tx
            .query_opt(
                r#"select "company"."id", "company"."name", "company"."gstin" from "customer"
                   inner join "company" on "company"."id" = "customer"."company_id" where "customer"."id" = $1"#,
                &[&id],
            )
            .await
            .map_err(db_err)?
        {
            Some(r) => row_obj(&r, &["id", "name", "gstin"]),
            None => V::Null,
        },
    };
    let spent: i32 = tx
        .query_opt(&format!(r#"select {} from "customer" "c" where "c"."id" = $1"#, SPENT), &[&id])
        .await
        .map_err(db_err)?
        .map(|r| r.get(0))
        .unwrap_or(0);

    // Order events: cancels, returns, refunds, then a stable sort by time, newest first.
    let mut events: Vec<(DateTime<Utc>, V)> = Vec::new();
    for r in &cancels {
        events.push((
            r.get(1),
            V::obj()
                .set("amountPaise", V::Null)
                .set("returnNumber", V::Null)
                .set("rto", false)
                .set("reason", cell(r, 4))
                .set("id", cell(r, 0))
                .set("at", cell(r, 1))
                .set("orderId", cell(r, 2))
                .set("orderNumber", cell(r, 3))
                .set("kind", "cancelled")
                .build(),
        ));
    }
    for r in &returns {
        let kind: Option<String> = r.get(5);
        events.push((
            r.get(1),
            V::obj()
                .set("amountPaise", V::Null)
                .set("returnNumber", cell(r, 4))
                .set("rto", kind.as_deref() == Some("rto"))
                .set("reason", V::Null)
                .set("id", cell(r, 0))
                .set("at", cell(r, 1))
                .set("orderId", cell(r, 2))
                .set("orderNumber", cell(r, 3))
                .set("kind", "return")
                .build(),
        ));
    }
    for r in &refunds {
        events.push((
            r.get(1),
            V::obj()
                .set("amountPaise", cell(r, 4))
                .set("returnNumber", V::Null)
                .set("rto", false)
                .set("reason", V::Null)
                .set("id", cell(r, 0))
                .set("at", cell(r, 1))
                .set("orderId", cell(r, 2))
                .set("orderNumber", cell(r, 3))
                .set("kind", "refund")
                .build(),
        ));
    }
    // `b.at.getTime() - a.at.getTime()`: milliseconds, so times within one ms keep their order.
    events.sort_by(|a, b| b.0.timestamp_millis().cmp(&a.0.timestamp_millis()));

    let real: Vec<&tokio_postgres::Row> = orders.iter().filter(|o| !o.get::<_, bool>(8)).collect();
    let live = real.iter().filter(|o| o.get::<_, String>(2) != "cancelled").count();
    let average = if live > 0 { ((spent as f64) / (live as f64) + 0.5).floor() as i64 } else { 0 };
    let order_keys = ["id", "number", "status", "paymentStatus", "fulfillmentStatus", "paymentMethod", "totalPaise", "placedAt", "isTest"];

    let mut fields: Vec<(String, V)> = Vec::new();
    for (i, (k, _)) in CUSTOMER_COLS.iter().enumerate() {
        let v = if *k == "phone" { V::from(phone.clone()) } else { cell(&raw, i) };
        fields.push((k.to_string(), v));
    }
    fields.push(("company".into(), company));
    fields.push(("orders".into(), V::A(orders.iter().map(|r| row_obj(r, &order_keys)).collect())));
    fields.push((
        "notifications".into(),
        V::A(sent.iter().map(|r| row_obj(r, &["id", "channel", "template", "status", "orderId", "createdAt"])).collect()),
    ));
    fields.push(("notes".into(), V::A(notes.iter().map(|r| row_obj(r, &["id", "body", "author", "createdAt"])).collect())));
    fields.push(("orderEvents".into(), V::A(events.into_iter().map(|(_, v)| v).collect())));
    fields.push((
        "totals".into(),
        V::obj()
            .set("orderCount", real.len() as i64)
            .set("spentPaise", spent)
            .set("lastOrderAt", real.first().map(|r| cell(r, 7)).unwrap_or(V::Null))
            .set("firstOrderAt", real.last().map(|r| cell(r, 7)).unwrap_or(V::Null))
            .set("averagePaise", average)
            .build(),
    ));

    let addresses = tx
        .query(
            r#"select "id", "name", "line1", "line2", "city", "state_code", "pincode", "phone", "label", "is_default", "is_default_billing", "business_name", "gstin"
               from "customer_address" where "customer_address"."customer_id" = $1
               order by "customer_address"."is_default" desc, "customer_address"."created_at" desc, "customer_address"."id" asc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let addr_keys = ["id", "name", "line1", "line2", "city", "stateCode", "pincode", "phone", "label", "isDefault", "isDefaultBilling", "businessName", "gstin"];
    fields.push(("addresses".into(), V::A(addresses.iter().map(|r| row_obj(r, &addr_keys)).collect())));
    let has_phone = phone.as_deref().map(|p| !p.is_empty()).unwrap_or(false);
    let suggestion = if has_phone { V::Null } else { suggest_phone(ctx, id, default_address.as_ref(), secret).await? };
    fields.push(("phoneSuggestion".into(), suggestion));
    Ok(V::O(fields))
}
