//! Finance wave A2 (part 2): `gstInvoicesProducts.update` (api gst-invoices-products.ts,
//! gst-product-tax.service.ts `updateProductTax`), split out of fin_gst2.rs for the file size.
use super::kit_writes_a::{back, now, parse_in};
use super::writes::record_change;
use super::{query_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::Value;
use uuid::Uuid;

fn installed_first() -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the GST invoices app first"))
}

fn uuid_of(s: &str) -> R<Uuid> {
    s.parse().map_err(|_| back("input: uuid"))
}

// ---- gstInvoicesProducts.update (`updateProductTax`) -------------------------------------------

const GST_RATES: [i64; 7] = [0, 3, 5, 12, 18, 28, 40];
const MAX_MATCH: i64 = 5000;

/// `gstInvoicesProducts.update`: HSN and rate on the products (cleared on their variants), Charge
/// GST on every variant.
pub async fn gst_products_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_products_update"), &i)?;
    let change = &input["change"];
    let hs = change.get("hsCode");
    let rate = change.get("gstRatePercent");
    let taxable = change.get("taxable").and_then(Value::as_bool);
    if hs.is_none() && rate.is_none() && taxable.is_none() {
        return Err(back("input: Nothing to change (zod refine; TS answers)"));
    }
    let rate_v: Option<Option<i32>> = match rate {
        None => None,
        Some(Value::Null) => Some(None),
        Some(v) => {
            let n = v.as_i64().ok_or_else(|| back("input: gstRatePercent"))?;
            if !GST_RATES.contains(&n) {
                return Err(back("input: a GST rate off the list (zod refine; TS answers)"));
            }
            Some(Some(n as i32))
        }
    };
    let hs_v: Option<Option<String>> = match hs {
        None => None,
        Some(Value::Null) => Some(None),
        Some(v) => Some(Some(v.as_str().ok_or_else(|| back("input: hsCode"))?.to_string())),
    };
    if !super::kit_batch4::app_entry(ctx, "gst-invoices").await?.0 {
        return Err(installed_first());
    }
    let ids: Vec<Uuid> = if let Some(a) = input.pointer("/target/ids").and_then(Value::as_array) {
        a.iter().map(|x| x.as_str().ok_or_else(|| back("input: ids")).and_then(uuid_of)).collect::<R<_>>()?
    } else {
        let m = input.pointer("/target/match").ok_or_else(|| back("input: target"))?;
        let filter = m["filter"].as_str().unwrap_or("all");
        let eff = r#"coalesce(nullif("variant"."hs_code", ''), nullif("product"."hs_code", ''))"#;
        let having = match filter {
            "missing_hsn" => format!(" having count(*) filter (where {eff} is null) > 0"),
            "missing_rate" => r#" having count(*) filter (where coalesce("variant"."gst_rate_percent", "product"."gst_rate_percent") is null) > 0"#.to_string(),
            "gst_off" => r#" having count(*) filter (where not "variant"."taxable") > 0"#.to_string(),
            _ => String::new(),
        };
        let q = m.get("search").and_then(Value::as_str).map(super::input::js_trim).filter(|s| !s.is_empty()).map(|s| format!("%{s}%"));
        let rows = query_c(
            ctx,
            &format!(
                // rust-api-ok: fixed fragments; capped at MAX_MATCH + 1
                r#"select "product"."id" from "product" inner join "variant" on "variant"."product_id" = "product"."id" where ("product"."is_gift_card" = false and "product"."is_system_test" = false and "product"."status" <> 'archived' and "variant"."archived_at" is null and ($1::text is null or "product"."title" ilike $1)) group by "product"."id"{having} limit $2"#
            ),
            &[&q, &(MAX_MATCH + 1)],
        )
        .await?;
        if rows.len() as i64 > MAX_MATCH {
            return Err(back("more products match than the 5000 cap (TS picks them in no fixed order)"));
        }
        rows.iter().map(|r| r.get(0)).collect()
    };
    if ids.is_empty() {
        let out = V::obj().set("products", 0i64).build();
        record_change(ctx, "gstInvoicesProducts.update", &i, &out).await;
        return Ok(out);
    }
    let at = now();
    if hs_v.is_some() || rate_v.is_some() {
        let mut s = super::order_where::Sql::default();
        let mut sets: Vec<String> = vec![];
        if let Some(h) = hs_v.clone() {
            sets.push(format!(r#""hs_code" = {}"#, s.p(h)));
        }
        if let Some(r) = rate_v {
            sets.push(format!(r#""gst_rate_percent" = {}"#, s.p(r)));
        }
        sets.push(format!(r#""updated_at" = {}"#, s.p(at)));
        let idp = s.p(ids.clone());
        query_c(
            ctx,
            &format!(
                // rust-api-ok: fixed SET fragments with bound params; the given products only
                r#"update "product" set {} where "product"."id" = any({idp}) returning "product"."id""#,
                sets.join(", ")
            ),
            &s.refs(),
        )
        .await?;
    }
    if hs_v.is_some() || rate_v.is_some() || taxable.is_some() {
        let mut s = super::order_where::Sql::default();
        let mut sets: Vec<String> = vec![];
        if hs_v.is_some() {
            sets.push(r#""hs_code" = null"#.to_string());
        }
        if rate_v.is_some() {
            sets.push(r#""gst_rate_percent" = null"#.to_string());
        }
        if let Some(t) = taxable {
            sets.push(format!(r#""taxable" = {}"#, s.p(t)));
        }
        sets.push(format!(r#""updated_at" = {}"#, s.p(at)));
        let idp = s.p(ids.clone());
        query_c(
            ctx,
            &format!(
                // rust-api-ok: fixed SET fragments with bound params; the given products' variants
                r#"update "variant" set {} where "variant"."product_id" = any({idp}) returning "variant"."id""#,
                sets.join(", ")
            ),
            &s.refs(),
        )
        .await?;
    }
    let out = V::obj().set("products", ids.len() as i64).build();
    record_change(ctx, "gstInvoicesProducts.update", &i, &out).await;
    Ok(out)
}
