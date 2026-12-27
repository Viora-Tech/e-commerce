//! Files round 5 (unswept): `shipments.indiaPostLabel` (india-post.service.ts `indiaPostLabel`,
//! shipping-indiapost label.tsx `IndiaPostLabel` + `decodeLabelRef`, core `shipFromFor`).
//! Our own 4 × 6 in India Post address label: service + COD/PREPAID, the article number as a
//! Code 128 barcode, the COD amount box, To and From, order, weight, customer id, booked day.
//! A read (`indiaPostLabel` is a read name in the action catalogue): no activity row, no heavy
//! budget (the TS procedure has none), no writes.
//! Hands back: input Zod refuses, a non-ASCII waybill (JS `toUpperCase`), several India Post
//! shipments with the same number (TS takes whichever Postgres returns first), a `cod=` in
//! `provider_ref` that is not plain integer text (JS `Number` cases), a courier secret that does
//! not decrypt (TS 500), shipFromFor's own hand-backs, a waybill Code 128 B cannot encode (TS 500),
//! and what pdf_draw refuses (a page break too close to call). A label taller than its page goes
//! on to a second page, as react-pdf breaks it.
//! Devanagari/CJK text is shaped by pdf_draw like react-pdf's font fallback. The PDF's `/Title` metadata
//! ("India Post <number>") is not written: parity compares page text and page count.
use super::pdf_draw::{bx, page, render, st, stack, tx, Al, N};
use super::pdf_font::Family;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use uuid::Uuid;

const INDIA_POST_ID: &str = "india-post";

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn not_found(msg: &str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

/// `ShipmentAddress` fields the label prints.
struct Addr {
    name: String,
    line1: String,
    line2: Option<String>,
    city: String,
    state: String,
    pincode: String,
    phone: String,
}

/// From shipFromFor's JSON address: every key is text there (line2 left out when empty).
fn addr_of(v: &Value) -> R<Addr> {
    let s = |k: &str| -> R<String> {
        match v.get(k) {
            Some(Value::String(x)) => Ok(x.clone()),
            // TS would print "undefined" in a template string; shipFromFor always sets these.
            _ => Err(back(format!("ship from: {k} missing"))),
        }
    };
    Ok(Addr {
        name: s("name")?,
        line1: s("line1")?,
        line2: v.get("line2").and_then(Value::as_str).map(str::to_string),
        city: s("city")?,
        state: s("state")?,
        pincode: s("pincode")?,
        phone: s("phone")?,
    })
}

/// `addressLines`: line1, line2, "City, ST 110001", "Phone ..", blank ones dropped (JS trim).
fn address_lines(a: &Addr) -> Vec<String> {
    [a.line1.clone(), a.line2.clone().unwrap_or_default(), format!("{}, {} {}", a.city, a.state, a.pincode), format!("Phone {}", a.phone)]
        .into_iter()
        .filter(|l| !super::input::js_trim(l).is_empty())
        .collect()
}

/// `Number(text)` for the `cod=` part, as far as plain integers go: Ok(n), or a hand-back for
/// the JS number syntaxes not copied (decimals, exponents, hex, signs, padding inside).
fn js_cod_number(raw: &str) -> R<i64> {
    let t = super::input::js_trim(raw);
    if t.is_empty() {
        return Ok(0);
    }
    let (neg, digits) = match t.strip_prefix('-') {
        Some(d) => (true, d),
        None => (false, t),
    };
    if !digits.is_empty() && digits.len() <= 15 && digits.bytes().all(|b| b.is_ascii_digit()) {
        let n: i64 = digits.parse().map_err(|_| back("provider_ref cod"))?;
        return Ok(if neg { -n } else { n });
    }
    // No digit at all: NaN, "Infinity" or "-Infinity", all not finite, so 0.
    if !t.bytes().any(|b| b.is_ascii_digit()) {
        return Ok(0);
    }
    Err(back("provider_ref cod= is not plain integer text (JS Number)"))
}

/// `decodeLabelRef`: (registered, codPaise). `new Map(raw.split(';').map(p => p.split('=')))`:
/// a later key wins, `a=b=c` keeps `b`, a bare key has no value.
fn decode_label_ref(raw: Option<&str>) -> R<(bool, i64)> {
    let mut svc: Option<Option<&str>> = None;
    let mut cod: Option<Option<&str>> = None;
    for p in raw.unwrap_or("").split(';') {
        let mut it = p.split('=');
        let k = it.next().unwrap_or("");
        let v = it.next();
        match k {
            "svc" => svc = Some(v),
            "cod" => cod = Some(v),
            _ => {}
        }
    }
    let registered = svc == Some(Some("registered"));
    let cod = match cod {
        None | Some(None) => 0,
        Some(Some(v)) => js_cod_number(v)?,
    };
    Ok((registered, cod))
}

/// `(weightGrams / 1000).toFixed(3)` for whole grams.
fn kg(grams: i64) -> String {
    let a = grams.unsigned_abs();
    format!("{}{}.{:03} kg", if grams < 0 { "-" } else { "" }, a / 1000, a % 1000)
}

fn rule() -> super::pdf_draw::S {
    st().bb(1.0, "#000000")
}

/// `<Party>`.
fn party(heading: &str, a: &Addr) -> N {
    let mut kids = vec![tx(st().size(7.0).weight(700).ls(0.8), heading), tx(st().size(11.0).weight(700), a.name.clone())];
    for l in address_lines(a) {
        kids.push(tx(st().size(9.0), l));
    }
    bx(st().gap(1.5), kids)
}

struct Label<'a> {
    article: &'a str,
    order_number: i64,
    store_name: &'a str,
    registered: bool,
    cod_paise: i64,
    weight_grams: Option<i64>,
    customer_id: Option<String>,
    booked_on: String,
    to: Addr,
    from: Addr,
}

/// `IndiaPostLabel` on one 288 × 432 pt page. Err = hand back.
fn label_pdf(l: &Label<'_>) -> Result<Vec<u8>, String> {
    let service = if l.registered { "SPEED POST · REGISTERED" } else { "SPEED POST" };
    let cod = l.cod_paise > 0;
    let head = st().size(12.0).weight(700);
    let mut kids = vec![
        bx(rule().pb(6.0).row().between(), vec![tx(head.clone(), service), tx(head, if cod { "COD" } else { "PREPAID" })]),
        bx(
            rule().pb(8.0),
            vec![bx(st().items(Al::Center), vec![super::pdf_invoice::bars(l.article, 52.0, 1.6, false), tx(st().size(11.0).weight(700).ls(1.5).mt(3.0), l.article)])],
        ),
    ];
    if cod {
        kids.push(bx(
            st().border(1.5, "#000000").pad(6.0).items(Al::Center),
            vec![tx(st().size(8.0).weight(700), "CASH ON DELIVERY · COLLECT"), tx(st().size(16.0).weight(700), super::pdf_docs::rupees(l.cod_paise))],
        ));
    }
    kids.push(bx(rule().pb(8.0), vec![party("TO", &l.to)]));
    kids.push(bx(rule().pb(8.0), vec![party("FROM (IF UNDELIVERED, RETURN TO)", &l.from)]));
    let weight = match l.weight_grams {
        Some(g) if g != 0 => kg(g),
        _ => String::new(),
    };
    kids.push(bx(st().row().between().size(8.0), vec![tx(st(), format!("Order #{} · {}", l.order_number, l.store_name)), tx(st(), weight)]));
    let who = match &l.customer_id {
        Some(c) => format!("Customer ID {c}"),
        None => "Booked at counter".into(),
    };
    kids.push(bx(st().row().between().size(8.0), vec![tx(st(), who), tx(st(), l.booked_on.clone())]));
    let p = page((288.0, 432.0), st().pad(14.0).gap(8.0).color("#000000"), kids);
    render(stack(Family::Inter), &[p])
}

/// `shipments.indiaPostLabel`: `can(ORDERS_READ)`, `{ waybill: z.string().trim().min(1).max(40) }`,
/// then `indiaPostLabel(.., waybill.toUpperCase())`.
pub async fn india_post_label(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let w = i.opt_str("waybill", 1, 40)?.ok_or_else(|| back("input: waybill (TS gives the Zod error)"))?;
    if !w.is_ascii() {
        return Err(back("a non-ASCII waybill (JS toUpperCase)"));
    }
    let waybill = w.to_ascii_uppercase();
    let store = ctx.scope.member.store_id;
    // TS reads under the store's RLS; the store filter here is the same scope, written out.
    let rows = query_c(
        ctx,
        r#"select "shipment"."order_id", "shipment"."fulfillment_order_id", "shipment"."waybill", "shipment"."provider_ref", "shipment"."weight_grams", "shipment"."created_at" from "shipment" where ("shipment"."provider" = $1 and "shipment"."waybill" = $2 and "shipment"."store_id" = $3)"#,
        &[&INDIA_POST_ID, &waybill, &store],
    )
    .await?;
    if rows.len() > 1 {
        return Err(back("several India Post shipments with this number (TS takes whichever Postgres returns first)"));
    }
    let Some(row) = rows.into_iter().next() else { return Err(not_found("No India Post parcel with that number.")) };
    let order_id: Uuid = row.get(0);
    let fo_id: Option<Uuid> = row.get(1);
    let article: String = row.get(2);
    let provider_ref: Option<String> = row.get(3);
    let weight: Option<i32> = row.get(4);
    let created: DateTime<Utc> = row.get(5);
    let o = query_opt_c(ctx, r#"select "order"."number", "order"."shipping_address_id", "order"."tax_origin" from "order" where ("order"."id" = $1 and "order"."store_id" = $2)"#, &[&order_id, &store]).await?;
    let addr_id: Option<Uuid> = o.as_ref().and_then(|r| r.get(1));
    let to = match addr_id {
        Some(a) => {
            query_opt_c(
                ctx,
                r#"select "name", "line1", "line2", "city", "state_code", "pincode", "phone" from "address" where ("address"."id" = $1 and "address"."store_id" = $2)"#,
                &[&a, &store],
            )
            .await?
        }
        None => None,
    };
    let (Some(o), Some(to)) = (o, to) else { return Err(not_found("The order has no shipping address.")) };
    let order_number: i32 = o.get(0);
    let tax_origin: Option<Value> = o.get(2);
    let to = Addr { name: to.get(0), line1: to.get(1), line2: to.get(2), city: to.get(3), state: to.get(4), pincode: to.get(5), phone: to.get(6) };
    let store_name: String = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&store]).await?.map(|r| r.get(0)).unwrap_or_default();
    let settings = super::courier_core::shipping_settings(ctx).await?;
    let location_id: Option<Uuid> = match fo_id {
        Some(f) => query_opt_c(ctx, r#"select "location_id" from "fulfillment_order" where ("fulfillment_order"."id" = $1 and "fulfillment_order"."store_id" = $2)"#, &[&f, &store])
            .await?
            .and_then(|r| r.get(0)),
        None => None,
    };
    let from = super::courier_shipfrom::ship_from_for(
        ctx,
        super::courier_shipfrom::ShipFromArgs { tax_origin: tax_origin.as_ref().filter(|v| !v.is_null()), location_id, store_address: false, settings: &settings, store_name: &store_name },
    )
    .await?;
    let from = addr_of(&from.address)?;
    // `connectedProviderById(registry, settings, secret, 'india-post')`, then the provider's
    // `customerId` (validateConfig: `r.customerId?.trim() || undefined`). The decrypted settings
    // stay in this function: only the customer id is printed, as TS prints it.
    let customer_id = match super::courier_core::connected(ctx, INDIA_POST_ID).await? {
        None => None,
        Some(_) => {
            let raw = settings.get("providers").and_then(|p| p.get(INDIA_POST_ID)).cloned().unwrap_or(Value::Null);
            let cfg = super::courier_core::decrypt_config(ctx, &raw)?;
            match cfg.get("customerId") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) => Some(super::input::js_trim(s).to_string()).filter(|s| !s.is_empty()),
                Some(_) => return Err(back("india post: customerId is not text (TS throws on trim)")),
            }
        }
    };
    let (registered, cod_paise) = decode_label_ref(provider_ref.as_deref())?;
    if !article.bytes().all(|b| (32..=126).contains(&b)) {
        return Err(back("a waybill Code 128 B cannot encode (TS answers 500)"));
    }
    let label = Label {
        article: &article,
        order_number: order_number as i64,
        store_name: &store_name,
        registered,
        cod_paise,
        weight_grams: weight.map(i64::from),
        customer_id,
        // `dayKey(row.createdAt)`: India's calendar day.
        booked_on: (created + Duration::minutes(330)).format("%Y-%m-%d").to_string(),
        to,
        from,
    };
    let bytes = label_pdf(&label).map_err(|e| back(format!("India Post label PDF: {e}")))?;
    Ok(V::file(format!("india-post-{article}.pdf"), "application/pdf", bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn label_ref_like_js() {
        assert_eq!(decode_label_ref(Some("svc=registered;cod=12345")).ok(), Some((true, 12345)));
        assert_eq!(decode_label_ref(Some("svc=speed;cod=0")).ok(), Some((false, 0)));
        assert_eq!(decode_label_ref(None).ok(), Some((false, 0)));
        assert_eq!(decode_label_ref(Some("cod")).ok(), Some((false, 0)));
        assert_eq!(decode_label_ref(Some("cod=abc")).ok(), Some((false, 0)));
        assert_eq!(decode_label_ref(Some("cod=1;cod=7")).ok(), Some((false, 7)));
        assert_eq!(decode_label_ref(Some("cod=5=9")).ok(), Some((false, 5)));
        assert!(decode_label_ref(Some("cod=1e3")).is_err());
    }

    #[test]
    fn weight_like_to_fixed() {
        assert_eq!(kg(1250), "1.250 kg");
        assert_eq!(kg(5), "0.005 kg");
        assert_eq!(kg(-500), "-0.500 kg");
    }
}
