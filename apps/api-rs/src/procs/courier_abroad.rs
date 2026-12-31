//! A parcel going abroad: what customs is told each booked line is worth (core
//! shipping/customs-value.ts `customsValues`, with shipping/invoice-number.ts `issuedInvoice` and
//! `invoiceGoods`, order/settlement.ts `parcelMoney`, `settlementPayments`, `currencyMoney`,
//! order/goods-value.ts `allocateReceived`, `foreignSettlement`, order/customer-currency.ts
//! `pricedInCustomerCurrency`, `orderInCurrency`, `balanceInCurrency`, `goodsInCurrency`,
//! `atInvoiceRate`). The split by rate and the goods after reductions are gst_document.rs.
//!
//! Amounts are JS numbers (f64), so every rounding lands on the same paisa. Proof:
//! courier_abroad_fixtures.rs replays tools/courier_abroad_db (TS on a scratch database).
//!
//! Hands back (always before any courier is asked) where TS would throw a TypeError or read a
//! value in a way not copied: a null line in the issued invoice's snapshot, or (on an invoice in
//! another currency) a total that is text, a list or an object (JS `Number()` not copied).
//!
//! Not live yet: no courier books abroad in api-rs ([`books_abroad`]), so Create shipment still
//! hands every parcel going abroad back; the booking input carries `customsPaise` once one does.
use super::courier_core::js_round;
use super::gst_document::{allocate_paise, goods_after_reductions, split_by_rate};
use super::kit_writes_a::back;
use super::{query_c, query_opt_c, R};
use crate::Ctx;
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

/// `CUSTOMER_CURRENCY_FROM`: 22 Dec 2026 00:00 IST, in Unix milliseconds.
const CUSTOMER_CURRENCY_FROM_MS: i64 = 1_797_877_800_000;

/// `CURRENCIES` (@commerce/money): each code and its minor digits.
const CURRENCIES: &[(&str, u32)] = &[
    ("INR", 2),
    ("USD", 2),
    ("EUR", 2),
    ("AED", 2),
    ("GBP", 2),
    ("SAR", 2),
    ("QAR", 2),
    ("KWD", 3),
    ("OMR", 3),
    ("BHD", 3),
    ("SGD", 2),
    ("AUD", 2),
    ("CAD", 2),
    ("MYR", 2),
    ("NPR", 2),
    ("LKR", 2),
    ("BDT", 2),
    ("JPY", 0),
    ("CHF", 2),
    ("NZD", 2),
    ("HKD", 2),
    ("ZAR", 2),
];

fn is_currency(code: &str) -> bool {
    CURRENCIES.iter().any(|(c, _)| *c == code)
}

/// `minorDigits`: 2 for a code not in `CURRENCIES`.
fn minor_digits(code: &str) -> u32 {
    CURRENCIES.iter().find(|(c, _)| *c == code).map_or(2, |(_, d)| *d)
}

/// `atInvoiceRate`.
fn at_invoice_rate(minor: f64, total_paise: f64, total_minor: f64) -> f64 {
    js_round((minor * total_paise) / total_minor)
}

/// `IssuedInvoice`.
pub(super) struct IssuedInvoice {
    pub number: String,
    pub fulfillment_order_id: Option<Uuid>,
    pub snapshot: Option<Value>,
}

/// `issuedInvoice(ctx, orderId, fulfillmentOrderId)`.
pub(super) async fn issued_invoice(ctx: &Ctx<'_>, order: Uuid, parcel: Option<Uuid>) -> R<Option<IssuedInvoice>> {
    let row = query_opt_c(
        ctx,
        r#"select number, fulfillment_order_id, snapshot from invoice where order_id = $1 and kind = 'tax_invoice' and status = 'issued' and number is not null order by (fulfillment_order_id is not distinct from $2) desc, created_at desc limit 1"#,
        &[&order, &parcel],
    )
    .await?;
    Ok(row.map(|r| IssuedInvoice { number: r.get(0), fulfillment_order_id: r.get(1), snapshot: r.get(2) }))
}

/// Units and their rupees, by order line, in the order TS's `Map` keeps them.
type Goods = Vec<(Uuid, f64, f64)>;

fn goods_get(goods: &Goods, id: Uuid) -> Option<(f64, f64)> {
    goods.iter().find(|g| g.0 == id).map(|g| (g.1, g.2))
}

/// JS `Number(v)` of a JSON value, for the cases read here (undefined is NaN, null is 0).
fn js_number(v: Option<&Value>) -> R<f64> {
    match v {
        None => Ok(f64::NAN),
        Some(Value::Null) => Ok(0.0),
        Some(Value::Bool(b)) => Ok(if *b { 1.0 } else { 0.0 }),
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(f64::NAN)),
        Some(_) => Err(back("customs: an invoice total that is not a number (JS Number() not copied)")),
    }
}

/// `x?.k` on a JSON value: undefined past null/undefined, a property of an object, undefined on
/// anything else (no string, number, boolean or list has the keys read here).
fn prop<'a>(v: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    match v {
        Some(Value::Object(o)) => o.get(k),
        _ => None,
    }
}

/// `invoiceGoods(invoice, parcelId)`.
fn invoice_goods(inv: &IssuedInvoice, parcel: Option<Uuid>) -> R<Goods> {
    let mut goods: Goods = Vec::new();
    if inv.fulfillment_order_id.is_some() && inv.fulfillment_order_id != parcel {
        return Ok(goods);
    }
    let snapshot = inv.snapshot.as_ref();
    let foreign = prop(snapshot, "inCurrency");
    let foreign_truthy = super::courier_core::truthy(foreign);
    let (mut total_paise, mut total_minor) = (f64::NAN, f64::NAN);
    if foreign_truthy {
        total_paise = js_number(prop(prop(snapshot, "totals"), "totalPaise"))?;
        total_minor = js_number(prop(prop(foreign, "totals"), "totalPaise"))?;
        if !(total_paise > 0.0 && total_minor > 0.0) {
            return Ok(goods);
        }
    }
    // `(foreign ?? snapshot)?.lines`.
    let base = match foreign {
        Some(f) if !f.is_null() => Some(f),
        _ => snapshot,
    };
    let Some(Value::Array(lines)) = prop(base, "lines") else { return Ok(goods) };
    for l in lines {
        let l = match l {
            Value::Null => return Err(back("customs: a null invoice line (TS throws reading it)")),
            Value::Object(o) => o,
            _ => continue,
        };
        if super::courier_core::truthy(l.get("charge")) {
            continue;
        }
        let Some(Value::String(line)) = l.get("orderLineId") else { continue };
        let (Some(Value::Number(q)), Some(Value::Number(t))) = (l.get("quantity"), l.get("totalPaise")) else { continue };
        // Keyed by the string as written: one not in the form Postgres prints never matches a
        // booked line in TS, so it is left out here.
        let Some(line) = Uuid::parse_str(line).ok().filter(|u| u.to_string() == *line) else { continue };
        let (q, t) = (q.as_f64().unwrap_or(f64::NAN), t.as_f64().unwrap_or(f64::NAN));
        let rupees = if foreign_truthy { at_invoice_rate(t, total_paise, total_minor) } else { t };
        match goods.iter_mut().find(|g| g.0 == line) {
            Some(g) => {
                g.1 += q;
                g.2 += rupees;
            }
            None => goods.push((line, q, rupees)),
        }
    }
    Ok(goods)
}

/// `ParcelMoney`, with the parcel's units in row order.
struct ParcelMoney {
    quantities: Vec<(Uuid, f64)>,
    shipping: f64,
    discount: f64,
    adjustment: f64,
    total: f64,
}

/// The order's money columns read here.
struct OrderMoney {
    total: f64,
    shipping: f64,
    discount: f64,
    adjustment: f64,
    placed_at_ms: Option<i64>,
    address: Option<Uuid>,
    shown_currency: Option<String>,
    shown_total: Option<i64>,
    shown_shipping: Option<i64>,
    shown_discount: Option<i64>,
}

async fn order_money(ctx: &Ctx<'_>, order: Uuid) -> R<Option<OrderMoney>> {
    let r = query_opt_c(
        ctx,
        r#"select "total_paise", "shipping_paise", "discount_paise", "payment_adjustment_paise", floor(extract(epoch from "placed_at") * 1000)::bigint, "shipping_address_id", "presentment_currency", "presentment_total_minor", "presentment_shipping_minor", "presentment_discount_minor" from "order" where "order"."id" = $1"#,
        &[&order],
    )
    .await?;
    Ok(r.map(|r| OrderMoney {
        total: f64::from(r.get::<_, i32>(0)),
        shipping: f64::from(r.get::<_, i32>(1)),
        discount: f64::from(r.get::<_, i32>(2)),
        adjustment: f64::from(r.get::<_, i32>(3)),
        placed_at_ms: r.get(4),
        address: r.get(5),
        shown_currency: r.get(6),
        shown_total: r.get(7),
        shown_shipping: r.get(8),
        shown_discount: r.get(9),
    }))
}

/// `parcelMoney(tx, orderId, parcelId)`.
async fn parcel_money(ctx: &Ctx<'_>, order: Uuid, parcel: Uuid) -> R<Option<ParcelMoney>> {
    let parcels = query_c(
        ctx,
        r#"select "id", "shipping_paise", "discount_paise", "adjustment_paise", "total_paise" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled') order by "fulfillment_order"."position" asc"#,
        &[&order],
    )
    .await?;
    let Some(at) = parcels.iter().position(|p| p.get::<_, Uuid>(0) == parcel) else { return Ok(None) };
    let rows = query_c(
        ctx,
        r#"select "fulfillment_order_line"."fulfillment_order_id", "fulfillment_order_line"."order_line_id", "fulfillment_order_line"."quantity", "order_line"."unit_price_paise" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where "order_line"."order_id" = $1"#,
        &[&order],
    )
    .await?;
    let rows: Vec<(Uuid, Uuid, f64, f64)> = rows.iter().map(|r| (r.get(0), r.get(1), f64::from(r.get::<_, i32>(2)), f64::from(r.get::<_, i32>(3)))).collect();
    let mut quantities: Vec<(Uuid, f64)> = Vec::new();
    for r in rows.iter().filter(|r| r.0 == parcel) {
        match quantities.iter_mut().find(|q| q.0 == r.1) {
            Some(q) => q.1 += r.2,
            None => quantities.push((r.1, r.2)),
        }
    }
    let p = &parcels[at];
    if let Some(total) = p.get::<_, Option<i32>>(4) {
        let or0 = |i: usize| f64::from(p.get::<_, Option<i32>>(i).unwrap_or(0));
        return Ok(Some(ParcelMoney { quantities, shipping: or0(1), discount: or0(2), adjustment: or0(3), total: f64::from(total) }));
    }
    let Some(o) = order_money(ctx, order).await? else { return Ok(None) };
    let goods: Vec<f64> = parcels
        .iter()
        .map(|p| {
            let id: Uuid = p.get(0);
            rows.iter().filter(|r| r.0 == id).fold(0.0, |s, r| s + r.2 * r.3)
        })
        .collect();
    let share_of = |total: f64| (if total < 0.0 { -1.0 } else { 1.0 }) * allocate_paise(total.abs(), &goods).get(at).copied().unwrap_or(0.0);
    let shipping = share_of(o.shipping);
    let discount = share_of(o.discount);
    let adjustment = share_of(o.adjustment);
    Ok(Some(ParcelMoney { quantities, shipping, discount, adjustment, total: goods[at] - discount + adjustment + shipping }))
}

/// `SettlementPayment`.
struct Payment {
    currency: String,
    amount_paise: f64,
    amount_minor: Option<f64>,
    settled_base: Option<f64>,
}

/// `settlementPayments(tx, orderId)`.
async fn settlement_payments(ctx: &Ctx<'_>, order: Uuid) -> R<Vec<Payment>> {
    let rows = query_c(
        ctx,
        r#"select "currency", "amount_paise", "amount_minor", "settled_base_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."status" in ('captured', 'refunded') and "payment"."refund_needed" = false)"#,
        &[&order],
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| Payment {
            currency: r.get(0),
            amount_paise: f64::from(r.get::<_, i32>(1)),
            amount_minor: r.get::<_, Option<i64>>(2).map(|m| m as f64),
            settled_base: r.get::<_, Option<i32>>(3).map(f64::from),
        })
        .collect())
}

/// `foreignSettlement(...)`: None for an order paid in rupees only; else the target rupees
/// (`targetPaise`, None while the gateway has not said).
fn foreign_settlement(payments: &[Payment], document: f64, _order: f64) -> Option<Option<f64>> {
    let foreign: Vec<&Payment> = payments.iter().filter(|p| p.currency.to_uppercase() != "INR").collect();
    if foreign.is_empty() || document <= 0.0 {
        return None;
    }
    let known = foreign.iter().all(|p| p.settled_base.is_some_and(|b| b > 0.0));
    let book = payments.iter().fold(0.0, |n, p| n + p.amount_paise);
    if !known || book <= 0.0 {
        return Some(None);
    }
    let base = payments.iter().fold(0.0, |n, p| n + if p.currency.to_uppercase() == "INR" { p.amount_paise } else { p.settled_base.unwrap_or(0.0) });
    Some(Some(js_round((document * base) / book)))
}

/// `allocateReceived(...)`'s goods.
fn allocate_received(goods: &[f64], shipping: f64, fee: f64, received: f64) -> Vec<f64> {
    let received = received.max(0.0);
    let sum = goods.iter().fold(0.0, |s, g| s + g);
    let rest = received - sum;
    if shipping > 0.0 && rest > 0.0 {
        return goods.to_vec();
    }
    let fee = if shipping <= 0.0 && fee < received { fee } else { 0.0 };
    allocate_paise(received - fee, goods)
}

/// `RupeeMoney`.
struct Rupees {
    shipping: f64,
    discount: f64,
    adjustment: f64,
    total: f64,
    quantities: Vec<(Uuid, f64)>,
}

/// `CurrencyMoney` (the parts `goodsInCurrency` reads).
struct InCurrency {
    total: f64,
    discount: f64,
    unit: Vec<(Uuid, f64)>,
    goods_rounding: f64,
}

/// `Parts`.
#[derive(Clone, Copy)]
struct Parts {
    total: f64,
    shipping: f64,
    fee: f64,
    discount: f64,
    goods_rounding: f64,
}

/// `balanceInCurrency(parts, goodsMinor, units, currency)`.
fn balance(p: Parts, goods: f64, units: f64, currency: &str) -> Option<Parts> {
    let off = p.total - (goods + p.shipping + p.fee - p.discount);
    if p.total <= 0.0 || off.abs() > (units + 4.0) * 10f64.powi(minor_digits(currency) as i32) {
        return None;
    }
    let on_delivery = p.shipping > 0.0 && p.shipping + off > 0.0;
    let goods_rounding = if on_delivery { 0.0 } else { off };
    if goods + goods_rounding < p.discount {
        return None;
    }
    Some(Parts { shipping: if on_delivery { p.shipping + off } else { p.shipping }, goods_rounding, ..p })
}

fn units_of(m: &Rupees) -> f64 {
    m.quantities.iter().fold(0.0, |n, q| n + q.1)
}

/// One order line as `currencyMoney` reads it: id, units, unit price, the price shown.
struct CurrencyLine {
    id: Uuid,
    quantity: f64,
    unit: f64,
    shown: Option<f64>,
}

/// `orderInCurrency(input)`.
fn order_in_currency(order: &Rupees, lines_all: &[CurrencyLine], o: &OrderMoney, payments: &[Payment], parcels: &[Rupees], parcel_at: Option<usize>) -> Option<InCurrency> {
    let currency = payments.first()?.currency.to_uppercase();
    if currency == "INR" || !is_currency(&currency) {
        return None;
    }
    if payments.iter().any(|p| p.currency.to_uppercase() != currency || p.amount_minor.is_none_or(|m| m == 0.0)) {
        return None;
    }
    let paid = payments.iter().fold(0.0, |n, p| n + p.amount_minor.unwrap_or(0.0));
    let book = payments.iter().fold(0.0, |n, p| n + p.amount_paise);
    if order.total <= 0.0 || book < order.total {
        return None;
    }
    let at_rate = |paise: f64| js_round((paise * paid) / book);
    let total = if book == order.total { paid } else { at_rate(order.total) };
    let qty_of = |m: &Rupees, id: Uuid| m.quantities.iter().find(|q| q.0 == id).map(|q| q.1);
    let lines: Vec<&CurrencyLine> = lines_all.iter().filter(|l| qty_of(order, l.id).unwrap_or(0.0) > 0.0).collect();
    let as_placed = o.shown_currency.as_deref().map(str::to_uppercase).as_deref() == Some(currency.as_str())
        && o.shown_total.map(|t| t as f64) == Some(total)
        && lines.iter().all(|l| l.shown.is_some());
    let figures = |placed: bool| -> Option<(Vec<(Uuid, f64)>, Parts)> {
        let mut unit: Vec<(Uuid, f64)> = Vec::new();
        for l in &lines {
            let v = (if placed { l.shown } else { None }).unwrap_or_else(|| at_rate(l.unit));
            // `new Map(...)`: a later line with the same id replaces the value in place.
            match unit.iter_mut().find(|u| u.0 == l.id) {
                Some(u) => u.1 = v,
                None => unit.push((l.id, v)),
            }
        }
        let goods_of = |m: &Rupees| m.quantities.iter().fold(0.0, |n, (id, q)| n + q * unit.iter().find(|u| u.0 == *id).map_or(0.0, |u| u.1));
        let take = |paise: f64, minor: Option<i64>| if paise > 0.0 { (if placed { minor.map(|m| m as f64) } else { None }).unwrap_or_else(|| at_rate(paise)) } else { 0.0 };
        let parts = balance(
            Parts {
                total,
                shipping: take(order.shipping, o.shown_shipping),
                fee: at_rate(order.adjustment.max(0.0)),
                discount: take(order.discount, o.shown_discount) + at_rate((-order.adjustment).max(0.0)),
                goods_rounding: 0.0,
            },
            goods_of(order),
            units_of(order),
            &currency,
        )?;
        Some((unit, parts))
    };
    let (unit, parts) = (if as_placed { figures(true) } else { None }).or_else(|| figures(false))?;
    let Some(at) = parcel_at else {
        return Some(InCurrency { total: parts.total, discount: parts.discount, unit, goods_rounding: parts.goods_rounding });
    };
    let sent = |id: Uuid| parcels.iter().fold(0.0, |n, p| n + qty_of(p, id).unwrap_or(0.0));
    if lines.iter().any(|l| Some(sent(l.id)) != qty_of(order, l.id)) {
        return None;
    }
    let share = |minor: f64, weight: &dyn Fn(&Rupees) -> f64| allocate_paise(minor, &parcels.iter().map(weight).collect::<Vec<_>>());
    let totals = share(parts.total, &|p| p.total);
    let shippings = share(parts.shipping, &|p| p.shipping);
    let fees = share(parts.fee, &|p| p.adjustment.max(0.0));
    let discounts = share(parts.discount, &|p| (p.discount - p.adjustment.min(0.0)).max(0.0));
    let goods_of = |m: &Rupees| m.quantities.iter().fold(0.0, |n, (id, q)| n + q * unit.iter().find(|u| u.0 == *id).map_or(0.0, |u| u.1));
    let shares: Vec<Option<Parts>> = parcels
        .iter()
        .enumerate()
        .map(|(i, p)| {
            balance(
                Parts {
                    total: totals.get(i).copied().unwrap_or(0.0),
                    shipping: shippings.get(i).copied().unwrap_or(0.0),
                    fee: fees.get(i).copied().unwrap_or(0.0),
                    discount: discounts.get(i).copied().unwrap_or(0.0),
                    goods_rounding: 0.0,
                },
                goods_of(p),
                units_of(p),
                &currency,
            )
        })
        .collect();
    let mine = shares.get(at).copied().flatten()?;
    if shares.iter().any(Option::is_none) {
        return None;
    }
    Some(InCurrency { total: mine.total, discount: mine.discount, unit, goods_rounding: mine.goods_rounding })
}

/// `goodsInCurrency(money, lines)`: each line's gross less its discount share.
fn goods_in_currency(m: &InCurrency, lines: &[(Uuid, f64)]) -> Option<Vec<f64>> {
    let mut goods: Vec<(f64, f64)> = Vec::new(); // (quantity, gross)
    for (id, q) in lines {
        let unit = m.unit.iter().find(|u| u.0 == *id)?.1;
        goods.push((*q, unit * q));
    }
    if m.goods_rounding != 0.0 {
        let at = goods.iter().rposition(|g| g.0 == 1.0).or(if goods.is_empty() { None } else { Some(goods.len() - 1) })?;
        goods[at].1 += m.goods_rounding;
        if goods[at].1 <= 0.0 {
            return None;
        }
    }
    let cuts = allocate_paise(m.discount, &goods.iter().map(|g| g.1).collect::<Vec<_>>());
    Some(goods.iter().enumerate().map(|(i, g)| g.1 - cuts.get(i).copied().unwrap_or(0.0)).collect())
}

/// `parcelShares(tx, orderId)`.
async fn parcel_shares(ctx: &Ctx<'_>, order: Uuid) -> R<Vec<(Uuid, Rupees)>> {
    let ids = query_c(ctx, r#"select "id" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled') order by "fulfillment_order"."position" asc"#, &[&order]).await?;
    let mut out = Vec::new();
    for r in &ids {
        let id: Uuid = r.get(0);
        if let Some(m) = parcel_money(ctx, order, id).await? {
            out.push((id, Rupees { shipping: m.shipping, discount: m.discount, adjustment: m.adjustment, total: m.total, quantities: m.quantities }));
        }
    }
    Ok(out)
}

/// `futureInvoiceGoods(ctx, at)`.
async fn future_invoice_goods(ctx: &Ctx<'_>, order: Uuid, parcel: Option<Uuid>) -> R<Goods> {
    let Some(o) = order_money(ctx, order).await? else { return Ok(Vec::new()) };
    let store_rate: Option<i32> = query_opt_c(ctx, r#"select "gst_rate_percent" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let pm = match parcel {
        Some(p) => parcel_money(ctx, order, p).await?,
        None => None,
    };
    let (m_total, m_shipping, m_discount, m_adjustment) = match &pm {
        Some(p) => (p.total, p.shipping, p.discount, p.adjustment),
        None => (o.total, o.shipping, o.discount, o.adjustment),
    };
    let rows = query_c(
        ctx,
        r#"select "id", "quantity", "unit_price_paise", "presentment_unit_price_minor", "gst_rate_percent" from "order_line" where "order_line"."order_id" = $1 order by "order_line"."id" asc"#,
        &[&order],
    )
    .await?;
    let all: Vec<CurrencyLine> = rows
        .iter()
        .map(|r| CurrencyLine { id: r.get(0), quantity: f64::from(r.get::<_, i32>(1)), unit: f64::from(r.get::<_, i32>(2)), shown: r.get::<_, Option<i64>>(3).map(|m| m as f64) })
        .collect();
    let rates: Vec<Option<i32>> = rows.iter().map(|r| r.get(4)).collect();
    // (index into all, units).
    let lines: Vec<(usize, f64)> = all
        .iter()
        .enumerate()
        .filter_map(|(i, l)| {
            let q = match &pm {
                Some(p) => p.quantities.iter().find(|x| x.0 == l.id).map_or(0.0, |x| x.1),
                None => l.quantity,
            };
            (q > 0.0).then_some((i, q))
        })
        .collect();
    let priced: Vec<(f64, f64)> = lines.iter().map(|(i, q)| (q * all[*i].unit, f64::from(rates[*i].or(store_rate).unwrap_or(0)).max(0.0))).collect();
    let fee = m_adjustment.max(0.0);
    let payments = settlement_payments(ctx, order).await?;
    let foreign = foreign_settlement(&payments, m_total, o.total);
    let received = foreign.flatten().unwrap_or(m_total);
    let in_currency = match foreign {
        None => None,
        Some(_) => currency_goods(ctx, &o, &all, &lines, &payments, order, parcel).await?,
    };
    let paise: Vec<f64> = if let Some((minor, total_minor)) = in_currency {
        minor.iter().map(|m| at_invoice_rate(*m, received, total_minor)).collect()
    } else if foreign.is_some() {
        allocate_received(&priced.iter().map(|p| p.0).collect::<Vec<_>>(), m_shipping, fee, received)
    } else {
        let split = split_by_rate(&priced, m_total, m_discount + (-m_adjustment).max(0.0));
        let groups: Vec<(f64, f64)> = split.rates.iter().enumerate().map(|(i, r)| (*r, split.amounts.get(i).copied().unwrap_or(0.0))).collect();
        goods_after_reductions(&priced, &groups, split.principal_rate, m_shipping + fee)
    };
    Ok(lines.iter().enumerate().map(|(k, (i, q))| (all[*i].id, *q, paise.get(k).copied().unwrap_or(0.0))).collect())
}

/// `currencyGoods(ctx, input)`: (each line's minor amount, the total minor).
async fn currency_goods(ctx: &Ctx<'_>, o: &OrderMoney, all: &[CurrencyLine], lines: &[(usize, f64)], payments: &[Payment], order: Uuid, parcel: Option<Uuid>) -> R<Option<(Vec<f64>, f64)>> {
    // `placed_at` is NOT NULL in the schema.
    let Some(placed) = o.placed_at_ms else { return Err(back("customs: an order with no placed_at")) };
    if placed < CUSTOMER_CURRENCY_FROM_MS {
        return Ok(None);
    }
    let Some(address) = o.address else { return Ok(None) };
    let country: Option<String> = query_opt_c(ctx, r#"select "country" from "address" where "address"."id" = $1"#, &[&address]).await?.map(|r| r.get(0));
    if country.unwrap_or_else(|| "IN".into()).to_uppercase() == "IN" {
        return Ok(None);
    }
    // `currencyMoney`.
    let shares = match parcel {
        Some(_) => parcel_shares(ctx, order).await?,
        None => Vec::new(),
    };
    let parcel_at = match parcel {
        Some(p) => match shares.iter().position(|s| s.0 == p) {
            Some(i) => Some(i),
            None => return Ok(None),
        },
        None => None,
    };
    let mut quantities: Vec<(Uuid, f64)> = Vec::new();
    for l in all {
        match quantities.iter_mut().find(|q| q.0 == l.id) {
            Some(q) => q.1 = l.quantity,
            None => quantities.push((l.id, l.quantity)),
        }
    }
    let whole = Rupees { shipping: o.shipping, discount: o.discount, adjustment: o.adjustment, total: o.total, quantities };
    let parcels: Vec<Rupees> = shares.into_iter().map(|s| s.1).collect();
    let Some(money) = order_in_currency(&whole, all, o, payments, &parcels, parcel_at) else { return Ok(None) };
    let booked: Vec<(Uuid, f64)> = lines.iter().map(|(i, q)| (all[*i].id, *q)).collect();
    Ok(goods_in_currency(&money, &booked).map(|minor| (minor, money.total)))
}

/// `customsValues(ctx, at, booked)`: each booked line's declared paise by order line; empty when
/// the goods come to nothing (the booking keeps the order's prices).
pub(super) async fn customs_values(ctx: &Ctx<'_>, order: Uuid, parcel: Option<Uuid>, invoice: Option<&IssuedInvoice>, booked: &[(Uuid, i32)]) -> R<HashMap<Uuid, f64>> {
    let printed = match invoice {
        Some(inv) => invoice_goods(inv, parcel)?,
        None => Vec::new(),
    };
    let covers = booked.iter().all(|(id, _)| goods_get(&printed, *id).is_some());
    let goods = if covers { printed } else { future_invoice_goods(ctx, order, parcel).await? };
    let mut values = HashMap::new();
    let mut total = 0.0;
    for (id, q) in booked {
        let q = f64::from(*q);
        let Some((gq, gp)) = goods_get(&goods, *id) else { return Ok(HashMap::new()) };
        if gq <= 0.0 {
            return Ok(HashMap::new());
        }
        let paise = if gq == q { gp } else { js_round((gp * q) / gq) };
        values.insert(*id, paise);
        total += paise;
    }
    Ok(if total > 0.0 { values } else { HashMap::new() })
}

/// Couriers whose booking of a parcel going abroad is proven byte-equal to TS. None yet:
/// ShipGlobal, DHL Express and FedEx all hand a label PDF back that TS rewrites with pdf-lib
/// (`shipmentDocumentsAsLabel`), which no Rust copy can match byte for byte (see
/// docs/handoff/changes/2026-12-31-api-rs-abroad.md). The domestic couriers refuse or ignore an
/// address abroad in ways not proven here.
pub(super) fn books_abroad(_provider: &str) -> bool {
    false
}
