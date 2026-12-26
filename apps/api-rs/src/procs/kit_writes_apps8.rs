//! Apps group 8 (unswept): the affiliate reads the admin calls through write paths
//! (`affiliates.trend`, `affiliates.ledgerCsv`), and more apps calls of this wave.
use super::kit_writes_a::{back, parse_in};
use super::{query_c, In, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::Value;
use uuid::Uuid;

/// `rupees(p)`: `(p / 100).toFixed(2)` for whole paise.
pub(super) fn rupees(p: i64) -> String {
    let sign = if p < 0 { "-" } else { "" };
    let a = p.unsigned_abs();
    format!("{sign}{}.{:02}", a / 100, a % 100)
}

/// `ledgerCsvCell`: formula characters neutralised, then quoted when needed.
pub(super) fn csv_cell(v: Option<&str>) -> String {
    let mut s = v.unwrap_or("").to_string();
    let starts = s.starts_with(['=', '+', '-', '@', '\t', '\r']);
    let number = {
        let b = s.strip_prefix('-').unwrap_or(&s);
        let (i, f) = b.split_once('.').map_or((b, None), |(i, f)| (i, Some(f)));
        !i.is_empty() && i.bytes().all(|c| c.is_ascii_digit()) && f.is_none_or(|f| !f.is_empty() && f.bytes().all(|c| c.is_ascii_digit()))
    };
    if starts && !number {
        s = format!("'{s}");
    }
    if s.contains(['"', ',', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

/// `affiliates.trend`: `affiliateTrend` + `topProducts` (10).
pub async fn aff_trend(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_trend"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let week = input.get("by").and_then(Value::as_str) != Some("month");
    let program: Option<Uuid> = match input.get("programId").and_then(Value::as_str) {
        Some(s) => Some(s.parse().map_err(|_| back("program id"))?),
        None => None,
    };
    let (unit, span) = if week { ("'week'", "interval '12 weeks'") } else { ("'month'", "interval '12 months'") };
    let sales = query_c(
        ctx,
        &format!(
            // rust-api-ok: unit and span are fixed fragments (week or month)
            r#"select to_char(date_trunc({unit}, ("affiliate_commission"."placed_at" at time zone 'Asia/Kolkata')), 'YYYY-MM-DD'), count(*)::int, coalesce(sum("affiliate_commission"."base_paise"), 0)::int, coalesce(sum("affiliate_commission"."commission_paise"), 0)::int from "affiliate_commission" where ("affiliate_commission"."status" <> 'reversed' and "affiliate_commission"."placed_at" > now() - {span} and ($1::uuid is null or "affiliate_commission"."program_id" = $1)) group by 1"#
        ),
        &[&program],
    )
    .await?;
    let clicks = query_c(
        ctx,
        &format!(
            // rust-api-ok: unit and span are fixed fragments (week or month)
            r#"select to_char(date_trunc({unit}, "affiliate_click_day"."day"::timestamp), 'YYYY-MM-DD'), coalesce(sum("affiliate_click_day"."clicks"), 0)::int from "affiliate_click_day" inner join "affiliate" on "affiliate"."id" = "affiliate_click_day"."affiliate_id" where ("affiliate_click_day"."day" > (now() at time zone 'Asia/Kolkata')::date - {span} and ($1::uuid is null or "affiliate"."program_id" = $1)) group by 1"#
        ),
        &[&program],
    )
    .await?;
    // (period, orders, sales, commission, clicks), in first-seen order then sorted by period.
    let mut points: Vec<(String, i64, i64, i64, i64)> = sales.iter().map(|r| (r.get(0), r.get::<_, i32>(1) as i64, r.get::<_, i32>(2) as i64, r.get::<_, i32>(3) as i64, 0)).collect();
    for c in &clicks {
        let (p, n): (String, i32) = (c.get(0), c.get(1));
        match points.iter_mut().find(|x| x.0 == p) {
            Some(x) => x.4 = n as i64,
            None => points.push((p, 0, 0, 0, n as i64)),
        }
    }
    points.sort_by(|a, b| crate::collate::locale_cmp(&a.0, &b.0));
    let top = query_c(
        ctx,
        r#"select p.id, p.title, count(distinct x.order_id)::int, sum(x.quantity)::int, coalesce(round(sum(x.share)), 0)::int
        from (select "order_line"."order_id" as order_id, "variant"."product_id" as product_id, "order_line"."quantity" as quantity,
            "affiliate_commission"."commission_paise" * "order_line"."unit_price_paise"::numeric * "order_line"."quantity" / nullif(sum("order_line"."unit_price_paise"::numeric * "order_line"."quantity") over (partition by "order_line"."order_id"), 0) as share
          from "affiliate_commission" join "order_line" on "order_line"."order_id" = "affiliate_commission"."order_id" join "variant" on "variant"."id" = "order_line"."variant_id"
          where "affiliate_commission"."status" <> 'reversed' and ($1::uuid is null or "affiliate_commission"."program_id" = $1)) x
        join "product" p on p.id = x.product_id group by p.id, p.title order by 4 desc limit 11"#,
        &[&program],
    )
    .await?;
    let units: Vec<i32> = top.iter().map(|r| r.get(3)).collect();
    if units.len() == 11 && units[9] == units[10] || units.windows(2).take(9).any(|w| w[0] == w[1]) {
        return Err(back("two top products sell the same units (TS order is not fixed)"));
    }
    let products: Vec<V> = top
        .iter()
        .take(10)
        .map(|r| {
            V::obj()
                .set("productId", r.get::<_, Uuid>(0).to_string())
                .set("title", r.get::<_, String>(1))
                .set("orders", r.get::<_, i32>(2) as i64)
                .set("units", r.get::<_, i32>(3) as i64)
                .set("commissionPaise", r.get::<_, i32>(4) as i64)
                .build()
        })
        .collect();
    let pts: Vec<V> = points.into_iter().map(|(p, o, s, c, k)| V::obj().set("period", p).set("orders", o).set("salesPaise", s).set("commissionPaise", c).set("clicks", k).build()).collect();
    Ok(V::obj().set("points", V::A(pts)).set("products", V::A(products)).build())
}

/// `affiliates.ledgerCsv` (`ledgerCsv`: `commissionLedger` up to 50,000 rows, newest first).
pub async fn aff_ledger_csv(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::kit_batch3::affiliates_program(ctx).await?;
    let rows = query_c(
        ctx,
        // rust-api-ok: the export reads the whole ledger (TS caps it at 50,000 rows)
        r#"select "affiliate_commission"."placed_at", "order"."number", "affiliate"."name", "affiliate"."code", "affiliate_commission"."source", "affiliate_commission"."status", "affiliate_commission"."base_paise", "affiliate_commission"."commission_paise", "affiliate_commission"."tds_paise", "affiliate_commission"."flag", "affiliate_commission"."reversed_reason" from "affiliate_commission" inner join "affiliate" on "affiliate"."id" = "affiliate_commission"."affiliate_id" inner join "order" on "order"."id" = "affiliate_commission"."order_id" order by "affiliate_commission"."placed_at" desc limit 50001"#,
        &[],
    )
    .await?;
    if rows.len() > 50_000 {
        return Err(back("ledger over 50,000 rows"));
    }
    let placed: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(0)).collect();
    if placed.windows(2).any(|w| w[0] == w[1]) {
        return Err(back("two commissions share the placed time (TS order is not fixed)"));
    }
    let mut lines = vec!["Placed,Order,Affiliate,Code,Source,Status,Sale (₹),Commission (₹),TDS (₹),Flag,Reversed because".to_string()];
    for r in &rows {
        let num: i32 = r.get(1);
        let cells = [
            Some(placed_day(r.get(0))),
            Some(format!("#{num}")),
            r.get::<_, Option<String>>(2),
            r.get::<_, Option<String>>(3),
            r.get::<_, Option<String>>(4),
            r.get::<_, Option<String>>(5),
            Some(rupees(r.get::<_, i32>(6) as i64)),
            Some(rupees(r.get::<_, i32>(7) as i64)),
            Some(rupees(r.get::<_, i32>(8) as i64)),
            r.get::<_, Option<String>>(9),
            r.get::<_, Option<String>>(10),
        ];
        lines.push(cells.iter().map(|c| csv_cell(c.as_deref())).collect::<Vec<_>>().join(","));
    }
    Ok(V::obj().set("csv", lines.join("\n")).build())
}

/// `loyalty.emails` (`loyaltyEmailBacklog`): per template, waiting and sent (Postgres group order,
/// as TS returns it).
pub async fn loyalty_emails(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::kit_batch3::loyalty_settings(ctx, In::new(serde_json::json!({}))).await?;
    let rows = query_c(
        ctx,
        r#"select "template", count(*) filter (where "loyalty_notification"."sent_at" is null)::int, count(*) filter (where "loyalty_notification"."sent_at" is not null)::int from "loyalty_notification" group by "loyalty_notification"."template""#,
        &[],
    )
    .await?;
    let out = V::A(rows.iter().map(|r| V::obj().set("template", r.get::<_, String>(0)).set("waiting", r.get::<_, i32>(1) as i64).set("sent", r.get::<_, i32>(2) as i64).build()).collect());
    super::writes::record_change(ctx, "loyalty.emails", &_i, &out).await;
    Ok(out)
}

/// `quantityBreaks.extraProducts` (`extraProductFacts`): per asked product (in the asked order),
/// title, lowest price and stock over its shown variants (null when any is untracked).
pub async fn qb_extra_products(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_qb_extra_products"), &i)?;
    super::kit::require_app(ctx, "quantity-breaks", "Install the Quantity breaks app first").await?;
    let ids: Vec<Uuid> = input.get("ids").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str()?.parse().ok()).collect()).unwrap_or_default();
    if ids.is_empty() {
        let out = V::A(vec![]);
        super::writes::record_change(ctx, "quantityBreaks.extraProducts", &i, &out).await;
        return Ok(out);
    }
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: SELLABLE_STOCK is a fixed fragment; at most 12 products
            r#"select "variant"."product_id", "product"."title", "variant"."price_paise", "variant"."hidden_on_store", case when "variant"."track_inventory" and not "product"."is_gift_card" then greatest(0, coalesce("sellable_stock"."on_hand", 0) - coalesce("sellable_stock"."reserved", 0)) end from "variant" inner join "product" on "product"."id" = "variant"."product_id" left join {} on "sellable_stock"."variant_id" = "variant"."id" where ("variant"."product_id" = any($1) and "variant"."price_paise" is not null) order by "variant"."position" asc"#,
            super::dashboard::SELLABLE_STOCK
        ),
        &[&ids],
    )
    .await?;
    let mut out = Vec::new();
    for id in &ids {
        let mine: Vec<_> = rows.iter().filter(|r| r.get::<_, Uuid>(0) == *id && !r.get::<_, bool>(3)).collect();
        let Some(first) = mine.first() else { continue };
        let price = mine.iter().map(|r| r.get::<_, Option<i32>>(2).unwrap_or(0) as i64).min().unwrap_or(0);
        let frees: Vec<Option<i32>> = mine.iter().map(|r| r.get(4)).collect();
        let stock = if frees.iter().all(Option::is_some) { V::from(frees.iter().map(|f| f.unwrap_or(0) as i64).sum::<i64>()) } else { V::Null };
        out.push(V::obj().set("id", id.to_string()).set("title", first.get::<_, String>(1)).set("pricePaise", price).set("stock", stock).build());
    }
    let out = V::A(out);
    super::writes::record_change(ctx, "quantityBreaks.extraProducts", &i, &out).await;
    Ok(out)
}

/// `search.synonyms.set` (`setSearchSynonyms`): trimmed, lower-cased, spaces folded, repeats
/// dropped, groups of 2+ words kept; saved in `store.preferences.searchSynonyms`.
pub async fn search_synonyms_set(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_search_synonyms_set"), &i)?;
    super::kit::require_app(ctx, "search", "Install the Search & discovery app first").await?;
    let mut clean: Vec<Value> = Vec::new();
    for g in input.get("groups").and_then(Value::as_array).cloned().unwrap_or_default() {
        let mut words: Vec<String> = Vec::new();
        for w in g.as_array().cloned().unwrap_or_default() {
            let w = super::ai_client::js_trim(w.as_str().unwrap_or(""));
            if !w.is_ascii() {
                return Err(back("non-ASCII synonym (JS case folding)"));
            }
            let lower = w.to_ascii_lowercase();
            let folded = lower.split(|c: char| super::ai_client::is_js_ws(c)).filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ");
            if !folded.is_empty() && !words.contains(&folded) {
                words.push(folded);
            }
        }
        if words.len() >= 2 {
            clean.push(Value::from(words));
        }
    }
    let clean = Value::Array(clean);
    super::exec_c(
        ctx,
        r#"update "store" set "preferences" = jsonb_set(coalesce("store"."preferences", '{}'::jsonb), '{searchSynonyms}', $2::jsonb, true) where "store"."id" = $1"#,
        &[&ctx.scope.member.store_id, &clean],
    )
    .await?;
    let out = V::J(clean);
    super::writes::record_change(ctx, "search.synonyms.set", &i, &out).await;
    Ok(out)
}

fn placed_day(d: DateTime<Utc>) -> String {
    d.format("%Y-%m-%d").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cells() {
        assert_eq!(rupees(12345), "123.45");
        assert_eq!(rupees(-5), "-0.05");
        assert_eq!(csv_cell(Some("=SUM(A1)")), "'=SUM(A1)");
        assert_eq!(csv_cell(Some("-12.00")), "-12.00");
        assert_eq!(csv_cell(Some("a,b")), "\"a,b\"");
        assert_eq!(csv_cell(None), "");
    }
}
