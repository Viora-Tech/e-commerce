//! Writes, orders area (round 3). `serials.addWithStock` (serials/add-with-stock.ts inside the
//! run-once ledger `oncePerRequest`), `serials.makeNumbers` (serials/numbers.ts, with the sticker
//! fit check of `stickerBars`), `shipments.splitParcel` (order/parcel-split.ts),
//! `orders.returnShipmentToBooked` and `orders.markShipmentCancelled` (shipping/shipment-cancel.ts:
//! records only, nothing is sent to the courier; the cancelled label's units are unpacked back to
//! stock as `unpackFulfillmentOrder` does).
//! Hands back to TS: bundles (their stock is routed through the recipe), refused splits (TS throws a
//! bare `CommerceError`), upper-case ids (TS locks and hashes the strings), non-ASCII serials or
//! prefixes, a replacement paid with store credit during the recompute.
use super::kit_writes_a::{back, now, parse_in, s_at, to_json};
use super::kit_writes_c::{adjust_stock, inventory_error, outbox};
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_orders1::{serial_err, serial_key, shipment_row};
use super::kit_writes_orders2::{add_serials, add_units, ascii_only, default_location, unit_event, SerialFail};
use super::mo_values::js_trim;
use super::writes::{record_change, record_change_noted, Note, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

fn has_upper(s: &str) -> bool {
    s.chars().any(|c| c.is_ascii_uppercase())
}

fn sha256_hex(s: &str) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn item_label(product: &str, variant: &str) -> String {
    let t = js_trim(variant).to_ascii_lowercase();
    if t.is_empty() || t == "default" || t == "default title" {
        product.to_string()
    } else {
        format!("{product} / {variant}")
    }
}

/// `{ added, refused, onHand }`.
fn with_on_hand(a: &super::kit_writes_orders2::Added, on_hand: Value) -> Value {
    let mut v = to_json(&a.to_v());
    v["onHand"] = on_hand;
    v
}

// ---- serials.addWithStock ---------------------------------------------------------------------

/// `serials.addWithStock`: scanned units on record at one place; with `newStock` the count rises
/// by the units accepted. The same request id again changes nothing and gives the first answer.
pub async fn serials_add_with_stock(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ser3_add_with_stock"), &i)?;
    let raw_request = s_at(&input, "requestId").unwrap_or_default().to_string();
    let raw_variant = s_at(&input, "variantId").unwrap_or_default().to_string();
    let raw_location = s_at(&input, "locationId").unwrap_or_default().to_string();
    if has_upper(&raw_request) || has_upper(&raw_variant) || has_upper(&raw_location) {
        return Err(back("upper-case ids (TS hashes and locks the strings)"));
    }
    let request = uid(&raw_request)?;
    let variant = uid(&raw_variant)?;
    let location = uid(&raw_location)?;
    let serials: Vec<String> = input.get("serials").and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_str().unwrap_or_default().to_string()).collect()).unwrap_or_default();
    ascii_only(&serials)?;
    let new_stock = input.get("newStock").and_then(Value::as_bool).unwrap_or(false);
    let store = ctx.scope.member.store_id;
    let asked = json!({ "variantId": raw_variant, "locationId": raw_location, "serials": serials, "newStock": new_stock });
    let hash = sha256_hex(&serde_json::to_string(&asked).map_err(|_| back("hash input"))?);
    query_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&format!("stock_request:{store}:{raw_request}")]).await?;
    let before = query_opt_c(
        ctx,
        r#"select "kind", "input_hash", "answer" from "stock_request" where ("stock_request"."store_id" = $1 and "stock_request"."request_id" = $2)"#,
        &[&store, &request],
    )
    .await?;
    if let Some(b) = before {
        if b.get::<_, String>(0) != "add_serials_with_stock" || b.get::<_, String>(1) != hash {
            return Err(inventory_error("REQUEST_ID_USED", "This was already saved with other details. Scan the code again."));
        }
        let mut answer = b.get::<_, Value>(2);
        match answer.as_object_mut() {
            Some(o) => {
                o.insert("replayed".into(), Value::Bool(true));
            }
            None => return Err(back("odd saved answer")),
        }
        // `context.activity.skip()`: a replay writes no activity row.
        return Ok(V::J(answer));
    }
    // `stockTarget`.
    let t = query_opt_c(
        ctx,
        r#"select p."title", v."title", v."track_inventory" from "variant" v inner join "product" p on p."id" = v."product_id"
           where (v."id" = $1 and v."store_id" = $2 and v."archived_at" is null and p."status" <> 'archived' and p."is_system_test" = false) for no key update of v"#,
        &[&variant, &store],
    )
    .await?
    .ok_or_else(|| inventory_error("VARIANT_NOT_FOUND", "This product was not found."))?;
    let name = item_label(&t.get::<_, String>(0), &t.get::<_, String>(1));
    let tracks: bool = t.get(2);
    if query_opt_c(ctx, r#"select 1 from "variant_component" where "variant_component"."variant_id" = $1 limit 1"#, &[&variant]).await?.is_some() {
        return Err(inventory_error("MADE_FROM_OTHERS", format!("{name} is made from other items. Add the serials on those items.")));
    }
    let by = ctx.session.email.clone();
    let fail = |f: SerialFail| -> Out {
        match f {
            SerialFail::Serial(code, msg) => serial_err(code, msg, None),
            SerialFail::NoLocation => inventory_error("LOCATION_NOT_FOUND", "Location not found"),
        }
    };
    let mut rules = None;
    let answer = if !new_stock {
        let done = add_serials(ctx, variant, &serials, Some(location), &by).await?.map_err(fail)?;
        with_on_hand(&done, Value::Null)
    } else {
        if !tracks {
            return Err(inventory_error("STOCK_NOT_TRACKED", format!("Stock is not counted for {name}. Turn on stock tracking first.")));
        }
        if query_opt_c(ctx, r#"select 1 from "location" where "location"."id" = $1"#, &[&location]).await?.is_none() {
            return Err(inventory_error("LOCATION_NOT_FOUND", "Location not found"));
        }
        rules = Some(super::kit_writes_c::stock_rules(ctx).await?);
        let before = adjust_stock(ctx, &variant, &location, 0, "received", None).await?;
        let done = add_serials(ctx, variant, &serials, Some(location), &by).await?.map_err(fail)?;
        let on_hand = if done.added.is_empty() {
            before
        } else {
            adjust_stock(ctx, &variant, &location, done.added.len() as i64, "received", None).await?
        };
        with_on_hand(&done, json!(on_hand))
    };
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "stock_request" ("id", "store_id", "request_id", "kind", "input_hash", "answer") values ({NEW_ID_SQL}, $1, $2, 'add_serials_with_stock', $3, $4)"#),
        &[&store, &request, &hash, &answer],
    )
    .await?;
    if let Some(r) = rules {
        super::collection_sync::sync(ctx, &r).await?;
    }
    let mut out = answer;
    out["replayed"] = Value::Bool(false);
    let out = V::J(out);
    let note = Note { before: Value::Null, after: Value::Null, label: None, resource_id: Some(raw_variant) };
    record_change_noted(ctx, "serials.addWithStock", &i, &out, Some(note)).await;
    Ok(out)
}

// ---- serials.makeNumbers ----------------------------------------------------------------------

const SERIAL_PREFIX_MAX: usize = 12;
const SERIAL_NUMBERS_MAX: i64 = 1000;
const MAX_LOOKS: usize = 100;

/// `code128Values(text, { short: true }).length`: start, data and check symbols.
fn code128_len(text: &str) -> usize {
    let chars: Vec<u8> = text.bytes().collect();
    let digits_at = |i: usize| chars[i..].iter().take_while(|c| c.is_ascii_digit()).count();
    let mut n = 1usize;
    let mut set_c = digits_at(0) >= 4 && digits_at(0) % 2 == 0;
    let mut i = 0usize;
    while i < chars.len() {
        let run = digits_at(i);
        if !set_c && (run >= 6 || (run >= 4 && i + run == chars.len())) {
            if run % 2 == 1 {
                n += 1;
                i += 1;
            }
            n += 1;
            set_c = true;
            continue;
        }
        if set_c {
            if run >= 2 {
                n += 1;
                i += 2;
                continue;
            }
            n += 1;
            set_c = false;
            continue;
        }
        n += 1;
        i += 1;
    }
    n + 1
}

/// `stickerBars(serial, size) !== null`: every symbol is 11 modules, the stop 13.
fn fits_sticker(serial: &str, size: &str) -> Option<bool> {
    let room: usize = match size {
        "40x20" => 320,
        "50x25" => 400,
        "75x50" => 600,
        _ => return None,
    };
    let modules = 11 * code128_len(serial) + 13;
    let module = (room / (modules + 20)).min(4);
    Some(module >= 2)
}

fn make_number(prefix: &str, n: i64) -> String {
    format!("{prefix}{n:05}")
}

fn units(n: i64) -> String {
    format!("{n} {}", if n == 1 { "unit" } else { "units" })
}

/// `serials.makeNumbers` (`makeStoreNumbers`): our own numbers, made once per request id.
pub async fn serials_make_numbers(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::heavy::heavy(ctx, "bulk").await?;
    let input = parse_in(zprog!("in_ser3_make_numbers"), &i)?;
    let raw_request = s_at(&input, "requestId").unwrap_or_default().to_string();
    let raw_variant = s_at(&input, "variantId").unwrap_or_default().to_string();
    if has_upper(&raw_request) || has_upper(&raw_variant) {
        return Err(back("upper-case ids"));
    }
    let request = uid(&raw_request)?;
    let variant = uid(&raw_variant)?;
    let raw_prefix = s_at(&input, "prefix").unwrap_or_default().to_string();
    if !raw_prefix.is_ascii() || raw_prefix.bytes().any(|b| b < 32 || b == 127) {
        return Err(back("a prefix with non-ASCII or control characters"));
    }
    let count = input.get("count").and_then(Value::as_i64).ok_or_else(|| back("input: count"))?;
    let line = match s_at(&input, "purchaseOrderLineId") {
        Some(l) => Some(uid(l)?),
        None => None,
    };
    let size = s_at(&input, "size").unwrap_or_default().to_string();
    let paper = s_at(&input, "paper").unwrap_or_default().to_string();
    let prefix: String = raw_prefix.chars().filter(|c| !c.is_ascii_whitespace()).collect::<String>().to_ascii_uppercase();
    let first = make_number(&prefix, 1);
    if !fits_sticker(&first, &size).ok_or_else(|| back("unknown sticker size"))? {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("{first} is too long for this sticker. Choose a larger sticker."))));
    }
    let fail = |code: &str, msg: String| serial_err(code, msg, None);
    if prefix.is_empty() {
        return Err(fail("SERIAL_EMPTY", "Type a prefix.".into()));
    }
    let b = prefix.as_bytes();
    if !b[0].is_ascii_alphanumeric() || !b.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == b'-') {
        return Err(fail("SERIAL_EMPTY", "Use only letters, digits and dashes in the prefix.".into()));
    }
    if prefix.len() > SERIAL_PREFIX_MAX {
        return Err(fail("SERIAL_EMPTY", format!("A prefix can be {SERIAL_PREFIX_MAX} characters.")));
    }
    if !(1..=SERIAL_NUMBERS_MAX).contains(&count) {
        return Err(fail("SERIAL_TOO_MANY", format!("Make 1 to {SERIAL_NUMBERS_MAX} numbers at a time.")));
    }
    let store = ctx.scope.member.store_id;
    query_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&format!("serial_numbers:{store}")]).await?;
    let before = query_opt_c(
        ctx,
        r#"select "id", "variant_id" from "serial_batch" where ("serial_batch"."store_id" = $1 and "serial_batch"."request_id" = $2)"#,
        &[&store, &request],
    )
    .await?;
    let serials: Vec<String> = if let Some(b) = before {
        if b.get::<_, Option<Uuid>>(1) != Some(variant) {
            return Err(fail("SERIAL_NOT_FOUND", "These numbers were made for another product.".into()));
        }
        let batch: Uuid = b.get(0);
        query_c(ctx, r#"select "serial" from "serial_number" where "serial_number"."batch_id" = $1 order by "serial_number"."position" asc"#, &[&batch])
            .await?
            .iter()
            .map(|r| r.get(0))
            .collect()
    } else {
        make_new(ctx, request, variant, &prefix, count, line, &size, &paper).await?
    };
    let out = V::obj().set("serials", V::A(serials.into_iter().map(V::S).collect())).build();
    record_change(ctx, "serials.makeNumbers", &i, &out).await;
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
async fn make_new(ctx: &Ctx<'_>, request: Uuid, variant: Uuid, prefix: &str, count: i64, line: Option<Uuid>, size: &str, paper: &str) -> R<Vec<String>> {
    let fail = |code: &str, msg: String| serial_err(code, msg, None);
    let store = ctx.scope.member.store_id;
    let found = query_opt_c(
        ctx,
        r#"select "product"."title", "product"."track_serials" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = $1 and "variant"."store_id" = $2)"#,
        &[&variant, &store],
    )
    .await?
    .ok_or_else(|| fail("SERIAL_NOT_FOUND", "Product not found.".into()))?;
    let title: String = found.get(0);
    if !found.get::<_, bool>(1) {
        return Err(fail("SERIALS_OFF", format!("Turn on serial numbers for {title} first.")));
    }
    if query_opt_c(ctx, r#"select 1 from "variant_component" where "variant_component"."variant_id" = $1 limit 1"#, &[&variant]).await?.is_some() {
        return Err(fail("SERIALS_OFF", format!("{title} is made from other items. Make the numbers on those items.")));
    }
    if let Some(l) = line {
        // `assertLineRoom`.
        let row = query_opt_c(
            ctx,
            r#"select "purchase_order_line"."variant_id", "purchase_order_line"."quantity", "purchase_order_line"."received", "purchase_order_line"."rejected", "purchase_order"."status" from "purchase_order_line" inner join "purchase_order" on "purchase_order"."id" = "purchase_order_line"."purchase_order_id" where ("purchase_order_line"."id" = $1 and "purchase_order"."store_id" = $2) for update"#,
            &[&l, &store],
        )
        .await?;
        let Some(row) = row.filter(|r| r.get::<_, Uuid>(0) == variant) else {
            return Err(fail("SERIAL_LINE_NOT_FOUND", "This item is not on the purchase order.".into()));
        };
        let status: String = row.get(4);
        let open = status == "ordered" || status == "partially_received";
        let waiting: i64 = query_one_c(
            ctx,
            r#"select count(*)::bigint from "serial_number" inner join "serial_batch" on "serial_batch"."id" = "serial_number"."batch_id" where ("serial_batch"."store_id" = $1 and "serial_batch"."purchase_order_line_id" = any($2) and not exists (select 1 from serial_unit u where u.store_id = serial_number.store_id and u.serial_key = serial_number.serial_key))"#,
            &[&store, &vec![l]],
        )
        .await?
        .get(0);
        let remaining = (i64::from(row.get::<_, i32>(1)) - i64::from(row.get::<_, i32>(2)) - i64::from(row.get::<_, i32>(3))).max(0);
        let room = if open { (remaining - waiting).max(0) } else { 0 };
        if count > room {
            let msg = if room == 0 {
                "Every unit still to come already has a number.".to_string()
            } else {
                format!("Only {} still to come {} no number.", units(room), if room == 1 { "has" } else { "have" })
            };
            return Err(fail("SERIAL_TOO_MANY", msg));
        }
    } else {
        let missing: i64 = query_one_c(
            ctx,
            r#"select greatest(0, greatest(0, coalesce((select sum(l.on_hand) from inventory_level l where l.store_id = $1 and l.variant_id = $2), 0)) - (select count(*) from serial_unit u where u.store_id = $1 and u.variant_id = $2 and u.status = 'in_stock'))::int as missing"#,
            &[&store, &variant],
        )
        .await?
        .get::<_, Option<i32>>(0)
        .map(i64::from)
        .unwrap_or(0);
        if count > missing {
            let msg = if missing == 0 {
                "Every unit in stock already has a number.".to_string()
            } else {
                format!("Only {} in stock {} no number.", units(missing), if missing == 1 { "has" } else { "have" })
            };
            return Err(fail("SERIAL_TOO_MANY", msg));
        }
    }
    // `freeNumbers`.
    let last: i64 = query_one_c(ctx, r#"select max("last_number")::bigint from "serial_batch" where ("serial_batch"."store_id" = $1 and "serial_batch"."prefix" = $2)"#, &[&store, &prefix])
        .await?
        .get::<_, Option<i64>>(0)
        .unwrap_or(0);
    let mut free: Vec<(i64, String)> = vec![];
    let mut next = last + 1;
    let mut done = false;
    for _ in 0..MAX_LOOKS {
        let block: Vec<(i64, String)> = (0..count).map(|k| (next + k, make_number(prefix, next + k))).collect();
        next += count;
        let keys: Vec<String> = block.iter().map(|b| serial_key(&b.1)).collect();
        let mut used: Vec<String> = query_c(ctx, r#"select "serial_key" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."serial_key" = any($2))"#, &[&store, &keys])
            .await?
            .iter()
            .map(|r| r.get(0))
            .collect();
        used.extend(
            query_c(ctx, r#"select "serial_key" from "serial_number" where ("serial_number"."store_id" = $1 and "serial_number"."serial_key" = any($2))"#, &[&store, &keys])
                .await?
                .iter()
                .map(|r| r.get::<_, String>(0)),
        );
        free.extend(block.into_iter().filter(|b| !used.contains(&serial_key(&b.1))));
        if free.len() as i64 >= count {
            free.truncate(count as usize);
            done = true;
            break;
        }
    }
    if !done {
        return Err(fail("SERIAL_TAKEN", format!("Too many numbers start with {prefix}. Use another prefix.")));
    }
    let by = ctx.session.email.clone();
    let last_n = free.last().map(|f| f.0).unwrap_or(0) as i32;
    let batch: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "serial_batch" ("id", "store_id", "request_id", "variant_id", "purchase_order_line_id", "prefix", "last_number", "sticker_size", "paper", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9) returning "id""#),
        &[&store, &request, &variant, &line, &prefix, &last_n, &size, &paper, &by],
    )
    .await?
    .get(0);
    for (position, (_, serial)) in free.iter().enumerate() {
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "serial_number" ("id", "store_id", "batch_id", "position", "serial", "serial_key") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5)"#),
            &[&store, &batch, &(position as i32), serial, &serial_key(serial)],
        )
        .await?;
    }
    let serials: Vec<String> = free.into_iter().map(|f| f.1).collect();
    if line.is_none() {
        // `stockNumbers`: at the places that miss serials, the rest at home.
        let places: Vec<(Uuid, i64)> = query_c(
            ctx,
            r#"select l.location_id, (l.on_hand - (select count(*) from serial_unit u where u.store_id = l.store_id and u.variant_id = l.variant_id and u.location_id = l.location_id and u.status = 'in_stock'))::int as missing from inventory_level l where l.store_id = $1 and l.variant_id = $2 order by missing desc, l.location_id"#,
            &[&store, &variant],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), i64::from(r.get::<_, Option<i32>>(1).unwrap_or(0))))
        .filter(|p| p.1 > 0)
        .collect();
        let home = default_location(ctx).await?;
        let mut left: Vec<String> = serials.clone();
        let mut shares: Vec<(Uuid, Vec<String>)> = vec![];
        for (loc, missing) in places {
            let k = (missing as usize).min(left.len());
            shares.push((loc, left.drain(..k).collect()));
        }
        if !left.is_empty() {
            shares.push((home, left));
        }
        for (loc, take) in shares {
            if take.is_empty() {
                continue;
            }
            let got = add_units(ctx, variant, &take, loc, &by).await?;
            if !got.refused.is_empty() {
                return Err(fail("SERIAL_TAKEN", "Someone just used one of these numbers. Try again.".into()));
            }
        }
    }
    Ok(serials)
}

// ---- shipments.splitParcel --------------------------------------------------------------------

fn reason_note(r: &str) -> Option<&'static str> {
    Some(match r {
        "not_ready" => "some items not ready",
        "preorder" => "pre-order items not arrived",
        "out_of_stock" => "waiting for stock",
        "customer_asked" => "the customer asked",
        "other" => "other",
        _ => return None,
    })
}

/// `shipments.splitParcel` (`splitFulfillmentOrder`): the units not kept move to a new parcel.
pub async fn shipments_split_parcel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shp3_split_parcel"), &i)?;
    let order_id = uid_at(&input, "orderId")?;
    let fo_id = uid_at(&input, "fulfillmentOrderId")?;
    let mut wanted: Vec<(Uuid, i64)> = vec![];
    for k in input.get("keep").and_then(Value::as_array).cloned().unwrap_or_default() {
        let ol = uid_at(&k, "orderLineId")?;
        let q = k.get("quantity").and_then(Value::as_i64).ok_or_else(|| back("input: quantity"))?;
        match wanted.iter_mut().find(|w| w.0 == ol) {
            Some(w) => w.1 = q,
            None => wanted.push((ol, q)),
        }
    }
    let reason: Option<String> = s_at(&input, "reason").map(String::from);
    let reason_words = match &reason {
        Some(r) => Some(reason_note(r).ok_or_else(|| back("unknown reason"))?),
        None => None,
    };
    let notify = input.get("notifyCustomer").and_then(Value::as_bool).unwrap_or(false);
    let store = ctx.scope.member.store_id;
    let fo = query_opt_c(
        ctx,
        r#"select "location_id", "gst_registration_id", "position", "status", "held_at" is not null, "needs_transfer", "tax_origin", "delivery_estimate" from "fulfillment_order" where ("fulfillment_order"."id" = $1 and "fulfillment_order"."order_id" = $2) for update"#,
        &[&fo_id, &order_id],
    )
    .await?
    .ok_or_else(|| back("parcel not found (TS throws it unmapped)"))?;
    if fo.get::<_, String>(3) != "open" || fo.get::<_, bool>(4) {
        return Err(back("parcel not open or on hold (TS throws it unmapped)"));
    }
    let location: Uuid = fo.get(0);
    let gst: Option<Uuid> = fo.get(1);
    let position: i32 = fo.get(2);
    let needs_transfer: bool = fo.get(5);
    let tax_origin: Option<Value> = fo.get(6);
    let estimate: Option<Value> = fo.get(7);
    let lines = query_c(
        ctx,
        r#"select "id", "order_line_id", "quantity", "fulfilled_quantity" from "fulfillment_order_line" where "fulfillment_order_line"."fulfillment_order_id" = $1 for update"#,
        &[&fo_id],
    )
    .await?;
    let (mut kept, mut moved) = (0i64, 0i64);
    let mut moves: Vec<(Uuid, Uuid, i32, i64)> = vec![]; // line id, order line, quantity, move
    for l in &lines {
        let (id, ol, q, f): (Uuid, Uuid, i32, i32) = (l.get(0), l.get(1), l.get(2), l.get(3));
        let open = i64::from(q - f);
        let stay = wanted.iter().find(|w| w.0 == ol).map(|w| w.1).unwrap_or(0);
        if stay < 0 || stay > open {
            return Err(back("a quantity is more than the parcel holds (TS throws it unmapped)"));
        }
        kept += stay;
        moved += open - stay;
        if open - stay > 0 {
            moves.push((id, ol, q, open - stay));
        }
    }
    if kept == 0 || moved == 0 {
        return Err(back("nothing kept or nothing left (TS throws it unmapped)"));
    }
    let last: Option<i32> = query_opt_c(ctx, r#"select "position" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" desc limit 1"#, &[&order_id])
        .await?
        .map(|r| r.get(0));
    let rest: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "fulfillment_order" ("id", "store_id", "order_id", "location_id", "gst_registration_id", "position", "status", "needs_transfer", "tax_origin", "delivery_estimate", "split_reason") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, 'open', $6, $7, $8, $9) returning "id""#),
        &[&store, &order_id, &location, &gst, &(last.unwrap_or(position) + 1), &needs_transfer, &tax_origin, &estimate, &reason],
    )
    .await?
    .get(0);
    for (_, ol, _, m) in &moves {
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "fulfillment_order_line" ("id", "store_id", "fulfillment_order_id", "order_line_id", "quantity") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
            &[&store, &rest, ol, &(*m as i32)],
        )
        .await?;
    }
    for (id, _, q, m) in &moves {
        let left = i64::from(*q) - m;
        if left == 0 {
            exec_c(ctx, r#"delete from "fulfillment_order_line" where "fulfillment_order_line"."id" = $1"#, &[id]).await?;
        } else {
            exec_c(ctx, r#"update "fulfillment_order_line" set "quantity" = $1 where "fulfillment_order_line"."id" = $2"#, &[&(left as i32), id]).await?;
        }
    }
    let none_i: Option<i32> = None;
    let none_j: Option<Value> = None;
    exec_c(
        ctx,
        r#"update "fulfillment_order" set "subtotal_paise" = $1, "discount_paise" = $1, "adjustment_paise" = $1, "shipping_paise" = $1, "total_paise" = $1, "tax_paise" = $1, "tax_breakdown" = $2, "updated_at" = $3 where "fulfillment_order"."id" = $4"#,
        &[&none_i, &none_j, &now(), &fo_id],
    )
    .await?;
    // `tellCustomer`.
    let mut told = None;
    if notify {
        let o = query_opt_c(ctx, r#"select "email", "phone", "imported_from" from "order" where "order"."id" = $1"#, &[&order_id]).await?;
        if let Some(o) = o {
            let email: Option<String> = o.get(0);
            let phone: Option<String> = o.get(1);
            let imported: Option<String> = o.get(2);
            let reachable = email.as_deref().is_some_and(|e| !js_trim(e).is_empty()) || phone.as_deref().is_some_and(|p| !js_trim(p).is_empty());
            if imported.is_none() && reachable {
                let at = now();
                outbox(ctx, "order.split", json!({ "orderId": order_id.to_string() })).await?;
                exec_c(ctx, r#"update "fulfillment_order" set "customer_told_at" = $1 where "fulfillment_order"."id" = $2"#, &[&at, &rest]).await?;
                told = Some(at);
            }
        }
    }
    let body = format!(
        "Split to ship in parts: {kept} item{} now, {moved} in a new parcel that ships later{}.{}",
        if kept == 1 { "" } else { "s" },
        reason_words.map(|w| format!(" ({w})")).unwrap_or_default(),
        if told.is_some() { " The customer was told." } else { "" },
    );
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&store, &order_id, &body, &ctx.session.email],
    )
    .await?;
    let out = V::obj().set("restId", V::S(rest.to_string())).set("customerToldAt", told.map(V::Date).unwrap_or(V::Null)).build();
    record_change(ctx, "shipments.splitParcel", &i, &out).await;
    Ok(out)
}

// ---- orders.returnShipmentToBooked / orders.markShipmentCancelled ------------------------------

/// `ShipmentActionRefused`: 412 with the message (the API's CommerceError mapping).
fn refused(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

/// `cancelBlock(row, { courierCancels: true })` as `ShipmentNotCancellable`: 412 with `{ block }`.
fn cancel_block(status: &str) -> Option<Out> {
    let (block, msg) = match status {
        "cancelled" => ("cancelled", "This shipment is already cancelled."),
        "delivered" | "rto" => ("settled", "This parcel was delivered or returned, so there is nothing to cancel."),
        "picked_up" | "in_transit" | "out_for_delivery" => ("picked_up", "The courier has already collected this parcel, so it can no longer be cancelled."),
        _ => return None,
    };
    Some(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg).with_data(json!({ "block": block }))))
}

struct Ship {
    id: Uuid,
    order_id: Uuid,
    provider: String,
    status: String,
    waybill: Option<String>,
    pickup_id: Option<Uuid>,
    parcel: Option<Uuid>,
}

async fn load_ship(ctx: &Ctx<'_>, id: Uuid) -> R<Ship> {
    let r = query_opt_c(
        ctx,
        r#"select "id", "order_id", "provider", "status", "waybill", "pickup_id", "fulfillment_order_id" from "shipment" where ("shipment"."id" = $1 and "shipment"."store_id" = $2)"#,
        &[&id, &ctx.scope.member.store_id],
    )
    .await?
    .ok_or_else(|| Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found")))?;
    Ok(Ship { id: r.get(0), order_id: r.get(1), provider: r.get(2), status: r.get(3), waybill: r.get(4), pickup_id: r.get(5), parcel: r.get(6) })
}

/// `leavePickup`: off every manifest that lists it, and one parcel fewer on its pickup.
async fn leave_pickup(ctx: &Ctx<'_>, s: &Ship) -> R<bool> {
    let store = ctx.scope.member.store_id;
    let manifests = query_c(
        ctx,
        r#"update "shipment_manifest" set "shipment_ids" = array_remove("shipment_manifest"."shipment_ids", $1::uuid) where ("shipment_manifest"."store_id" = $2 and $1::uuid = any("shipment_manifest"."shipment_ids")) returning "id""#,
        &[&s.id, &store],
    )
    .await?;
    if let Some(p) = s.pickup_id {
        exec_c(
            ctx,
            r#"update "shipment_pickup" set "expected_package_count" = greatest("shipment_pickup"."expected_package_count" - 1, 0), "updated_at" = $1 where ("shipment_pickup"."id" = $2 and "shipment_pickup"."store_id" = $3)"#,
            &[&now(), &p, &store],
        )
        .await?;
    }
    Ok(s.pickup_id.is_some() || !manifests.is_empty())
}

async fn order_note(ctx: &Ctx<'_>, order: Uuid, body: &str, author: Option<&str>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&ctx.scope.member.store_id, &order, &body, &author],
    )
    .await?;
    Ok(())
}

/// `orders.returnShipmentToBooked`: off its pickup and manifest, back to Booked; the label stays.
pub async fn orders_return_shipment_to_booked(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord3_return_to_booked"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let s = load_ship(ctx, id).await?;
    let reg = super::orders_get::Registry(super::kit::installed(ctx).await?);
    if let Some((label, caps)) = reg.get(&s.provider) {
        if caps.contains(&"pickup_at_booking") {
            let _ = label;
            return Err(back("courier schedules its own pickup at booking (refusal not covered by the sweep)"));
        }
    }
    if let Some(err) = cancel_block(&s.status) {
        return Err(err);
    }
    if !leave_pickup(ctx, &s).await? {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "This parcel is not on a pickup, so it is already in Booked.")));
    }
    exec_c(ctx, r#"update "shipment" set "pickup_id" = null, "updated_at" = $1 where "shipment"."id" = $2"#, &[&now(), &id]).await?;
    let waybill = s.waybill.clone().unwrap_or_else(|| "null".into());
    order_note(ctx, s.order_id, &format!("Took AWB {waybill} off its pickup. It is back in Booked, ready for another pickup."), Some(ctx.session.email.as_str())).await?;
    let out = shipment_row(ctx, id).await?;
    record_change(ctx, "orders.returnShipmentToBooked", &i, &out).await;
    Ok(out)
}

/// `unpackFulfillmentOrder(ctx, orderId, parcel)`: packed units back on the shelf.
async fn unpack(ctx: &Ctx<'_>, order: Uuid, parcel: Option<Uuid>) -> R<()> {
    let store = ctx.scope.member.store_id;
    let rows = query_c(
        ctx,
        r#"select "fulfillment_order_line"."id", "fulfillment_order_line"."fulfillment_order_id", "fulfillment_order_line"."order_line_id", "order_line"."variant_id", "fulfillment_order_line"."fulfilled_quantity", "fulfillment_order"."location_id", "fulfillment_order"."status" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" asc, "fulfillment_order_line"."id" asc for update of "fulfillment_order_line""#,
        &[&order],
    )
    .await?;
    struct Row {
        id: Uuid,
        parcel: Uuid,
        order_line: Uuid,
        variant: Option<Uuid>,
        n: i32,
        location: Option<Uuid>,
    }
    let rows: Vec<Row> = rows
        .iter()
        .filter(|r| r.get::<_, i32>(4) > 0 && r.get::<_, String>(6) != "cancelled" && parcel.map_or(true, |p| r.get::<_, Uuid>(1) == p))
        .map(|r| Row { id: r.get(0), parcel: r.get(1), order_line: r.get(2), variant: r.get(3), n: r.get(4), location: r.get(5) })
        .collect();
    if rows.iter().any(|r| r.location.is_none()) {
        return Err(back("a parcel without a location (TS moves the primary selling row)"));
    }
    for r in &rows {
        exec_c(ctx, r#"update "fulfillment_order_line" set "fulfilled_quantity" = 0 where "fulfillment_order_line"."id" = $1"#, &[&r.id]).await?;
        exec_c(ctx, r#"update "order_line" set "fulfilled_quantity" = greatest(0, "order_line"."fulfilled_quantity" - $1) where "order_line"."id" = $2"#, &[&r.n, &r.order_line]).await?;
        // `unshipCommittedStock`.
        let Some(v) = r.variant else { continue };
        let tracked = query_opt_c(ctx, r#"select "track_inventory" from "variant" where "variant"."id" = $1"#, &[&v]).await?.and_then(|x| x.get::<_, Option<bool>>(0)).unwrap_or(false);
        if !tracked {
            continue;
        }
        if query_opt_c(ctx, r#"select 1 from "variant_component" where "variant_component"."variant_id" = $1 limit 1"#, &[&v]).await?.is_some() {
            return Err(back("unpacking a bundle (TS routes its stock through the recipe)"));
        }
        let level = query_opt_c(
            ctx,
            r#"update "inventory_level" set "on_hand" = "inventory_level"."on_hand" + $1, "reserved" = "inventory_level"."reserved" + $1 where ("inventory_level"."variant_id" = $2 and "inventory_level"."location_id" = $3) returning "location_id""#,
            &[&r.n, &v, &r.location],
        )
        .await?;
        if let Some(l) = level {
            let loc: Uuid = l.get(0);
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "inventory_adjustment" ("id", "store_id", "variant_id", "location_id", "delta", "reason", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'other', 'Label cancelled: unpacked')"#),
                &[&store, &v, &loc, &r.n],
            )
            .await?;
        }
    }
    // `freeUnpackedSerials`.
    for r in &rows {
        let freed: Vec<Uuid> = query_c(
            ctx,
            r#"update "serial_unit" set "status" = 'in_stock', "location_id" = $1, "order_id" = null, "order_line_id" = null, "fulfillment_order_id" = null, "sold_at" = null, "updated_at" = $2 where ("serial_unit"."store_id" = $3 and "serial_unit"."status" = 'sold' and "serial_unit"."order_line_id" = $4 and coalesce("serial_unit"."fulfillment_order_id", $5) = $5) returning "id""#,
            &[&r.location, &now(), &store, &r.order_line, &r.parcel],
        )
        .await?
        .iter()
        .map(|x| x.get(0))
        .collect();
        if freed.is_empty() {
            continue;
        }
        exec_c(ctx, r#"update "serial_unit" set "replaced_by_id" = null, "updated_at" = $1 where "serial_unit"."replaced_by_id" = any($2)"#, &[&now(), &freed]).await?;
        let at = now();
        for u in &freed {
            unit_event(ctx, *u, "unpacked", Some(order), None, None, at).await?;
        }
    }
    let mut parcels: Vec<Uuid> = vec![];
    for r in &rows {
        if !parcels.contains(&r.parcel) {
            parcels.push(r.parcel);
        }
    }
    if !parcels.is_empty() {
        exec_c(
            ctx,
            r#"update "fulfillment_order" set "status" = 'open', "updated_at" = $1 where ("fulfillment_order"."id" = any($2) and "fulfillment_order"."status" = 'fulfilled')"#,
            &[&now(), &parcels],
        )
        .await?;
    }
    Ok(())
}

/// `orders.markShipmentCancelled`: cancelled on the courier's own app before pickup; recorded here
/// only, and the items go back to Unfulfilled and in stock.
pub async fn orders_mark_shipment_cancelled(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord3_mark_cancelled"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let s = load_ship(ctx, id).await?;
    let reg = super::orders_get::Registry(super::kit::installed(ctx).await?);
    let label = reg.get(&s.provider).map(|(l, _)| l.to_string()).unwrap_or_else(|| s.provider.clone());
    if let Some(err) = cancel_block(&s.status) {
        return Err(err);
    }
    if s.status != "created" {
        return Err(refused("This parcel was delivered or returned, so there is nothing to cancel."));
    }
    leave_pickup(ctx, &s).await?;
    exec_c(ctx, r#"update "shipment" set "status" = 'cancelled', "pickup_id" = null, "updated_at" = $1 where "shipment"."id" = $2"#, &[&now(), &id]).await?;
    let author = ctx.session.email.clone();
    let waybill = s.waybill.clone().unwrap_or_else(|| "null".into());
    order_note(
        ctx,
        s.order_id,
        &format!("Marked AWB {waybill} as cancelled (cancelled on {label}'s own app). Its items are back in Unfulfilled and in stock."),
        Some(author.as_str()),
    )
    .await?;
    // `unpackCancelled`.
    let others_live = s.parcel.is_none()
        && query_c(ctx, r#"select "status" from "shipment" where "shipment"."order_id" = $1"#, &[&s.order_id])
            .await?
            .iter()
            .any(|r| {
                let st: String = r.get(0);
                st != "cancelled" && st != "rto"
            });
    if !others_live {
        unpack(ctx, s.order_id, s.parcel).await?;
    }
    super::order_recompute::recompute(ctx, s.order_id).await?;
    // `releaseSharedOrders`.
    let riders = query_c(
        ctx,
        r#"delete from "shipment_shared_order" where "shipment_shared_order"."shipment_id" = any($1) returning "order_id", "fulfillment_order_id", "shipment_id""#,
        &[&vec![id]],
    )
    .await?;
    for r in &riders {
        let rider: Uuid = r.get(0);
        let parcel: Option<Uuid> = r.get(1);
        let box_id: Uuid = r.get(2);
        let wb: Option<String> = query_opt_c(ctx, r#"select "waybill" from "shipment" where "shipment"."id" = $1"#, &[&box_id]).await?.and_then(|x| x.get(0));
        unpack(ctx, rider, parcel).await?;
        order_note(
            ctx,
            rider,
            &format!("The shared box (AWB {}) was cancelled. This order's items are back to To ship.", wb.unwrap_or_default()),
            Some(author.as_str()),
        )
        .await?;
        super::order_recompute::recompute(ctx, rider).await?;
    }
    let out = shipment_row(ctx, id).await?;
    record_change(ctx, "orders.markShipmentCancelled", &i, &out).await;
    Ok(out)
}
