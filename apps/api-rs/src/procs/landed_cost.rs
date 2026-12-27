//! Landed cost, read side: core inventory/landed-cost.ts (the pure maths: `allocate`,
//! `splitCharge`, `computeLandedCosts`) and inventory/costing.ts (`costingGroup`,
//! `loadCosting`), and api services/landed-cost.service.ts `previewCosts` for
//! `purchaseOrders.costs` and `inboundShipments.costs`. No writes. Keep in step with those.
//! Integer paise in i128 where TS uses BigInt; a value TS would throw on hands back.
use super::kit::id;
use super::tables::PURCHASE_CHARGE;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

const SAFE: i128 = 9_007_199_254_740_991;

pub(super) struct Group {
    pub shipment: Option<Uuid>,
    pub orders: Vec<Uuid>,
}

/// `costingGroup` without locking (previews).
pub(super) async fn costing_group(ctx: &Ctx<'_>, po: Option<Uuid>, shipment: Option<Uuid>) -> R<Group> {
    let err = super::kit_writes_c::inventory_error;
    let (shipment, solo) = match po {
        Some(p) => {
            let row = query_opt_c(ctx, r#"select "id", "inbound_shipment_id" from "purchase_order" where "purchase_order"."id" = $1"#, &[&p])
                .await?
                .ok_or_else(|| err("PO_NOT_FOUND", "Purchase order not found"))?;
            (row.get::<_, Option<Uuid>>(1), Some(p))
        }
        None => (shipment, None),
    };
    if let Some(s) = shipment {
        if query_opt_c(ctx, r#"select "id" from "inbound_shipment" where "inbound_shipment"."id" = $1"#, &[&s]).await?.is_none() {
            return Err(err("SHIPMENT_NOT_FOUND", "Inbound shipment not found"));
        }
    }
    let rows = match shipment {
        Some(s) => query_c(ctx, r#"select "id", "status" from "purchase_order" where "purchase_order"."inbound_shipment_id" = $1 order by "purchase_order"."id" asc"#, &[&s]).await?,
        None => query_c(ctx, r#"select "id", "status" from "purchase_order" where "purchase_order"."id" = $1 order by "purchase_order"."id" asc"#, &[&solo]).await?,
    };
    Ok(Group { shipment, orders: rows.iter().filter(|r| r.get::<_, String>(1) != "cancelled").map(|r| r.get(0)).collect() })
}

#[derive(Clone)]
pub(super) struct Line {
    pub id: String,
    pub po: String,
    pub po_number: i32,
    pub variant: Uuid,
    pub quantity: i64,
    pub received: i64,
    pub rejected: i64,
    pub goods: i64,
    pub weight: Option<i64>,
    pub kind: String,
    pub free: bool,
}

pub(super) struct Charge {
    pub id: String,
    pub po: Option<String>,
    pub shipment: Option<String>,
    pub amount: i64,
    pub recoverable: bool,
    pub method: String,
    pub line_ids: Vec<String>,
    /// The stored `split_line_ids` / `manual_splits` JSON.
    pub split_line_ids: Value,
    pub manual: Value,
    pub row: Vec<(String, V)>,
}

pub(super) struct Alloc {
    pub method: String,
    pub splits: Vec<(String, i64)>,
}

pub(super) struct LineCost {
    pub goods: i64,
    pub charges: i64,
    pub recoverable: i64,
    pub landed_total: i64,
    pub landed_unit: i64,
}

/// `loadCosting`: the group's lines (by order number, line id) and charges (by created, id).
pub(super) async fn load_costing(ctx: &Ctx<'_>, g: &Group) -> R<(Vec<Line>, Vec<Charge>)> {
    let mut lines = Vec::new();
    if !g.orders.is_empty() {
        // rust-api-ok: one costing group's lines
        let rows = query_c(
            ctx,
            r#"select "purchase_order_line"."id"::text, "purchase_order_line"."purchase_order_id"::text, "purchase_order"."number", "purchase_order_line"."variant_id", "purchase_order_line"."quantity", "purchase_order_line"."received", "purchase_order_line"."rejected", "purchase_order_line"."unit_price_minor", "purchase_order_line"."kind", "purchase_order"."currency", "purchase_order"."fx_rate"::text, "variant"."weight_grams"
               from "purchase_order_line" inner join "purchase_order" on "purchase_order"."id" = "purchase_order_line"."purchase_order_id" inner join "variant" on "variant"."id" = "purchase_order_line"."variant_id"
               where "purchase_order_line"."purchase_order_id" = any($1) order by "purchase_order"."number" asc, "purchase_order_line"."id" asc"#,
            &[&g.orders],
        )
        .await?;
        for r in &rows {
            let quantity = i64::from(r.get::<_, i32>(4));
            let price = i64::from(r.get::<_, i32>(7));
            let kind: String = r.get(8);
            let goods = super::kit_batch10::to_paise(i128::from(quantity) * i128::from(price), &r.get::<_, String>(9), &r.get::<_, String>(10))?;
            lines.push(Line {
                id: r.get(0),
                po: r.get(1),
                po_number: r.get(2),
                variant: r.get(3),
                quantity,
                received: i64::from(r.get::<_, i32>(5)),
                rejected: i64::from(r.get::<_, i32>(6)),
                goods,
                weight: r.get::<_, Option<i32>>(11).map(i64::from),
                free: kind == "sample" || (kind == "replacement" && price == 0),
                kind,
            });
        }
    }
    let mut charges = Vec::new();
    let mut owners = Vec::new();
    let mut s = super::order_where::Sql::default();
    if !g.orders.is_empty() {
        owners.push(format!(r#""purchase_charge"."purchase_order_id" = any({})"#, s.p(g.orders.clone())));
    }
    if let Some(sh) = g.shipment {
        owners.push(format!(r#""purchase_charge"."inbound_shipment_id" = {}"#, s.p(sh)));
    }
    if !owners.is_empty() {
        let sql = format!(
            // rust-api-ok: one costing group's charges
            r#"{} where ({}) order by "purchase_charge"."created_at" asc, "purchase_charge"."id" asc"#,
            PURCHASE_CHARGE.select(),
            owners.join(" or ")
        );
        for r in query_c(ctx, &sql, &s.refs()).await? {
            let f = PURCHASE_CHARGE.fields(&r);
            let text = |k: &str| match super::field(&f, k) {
                V::S(x) => Some(x.clone()),
                _ => None,
            };
            let po = text("purchaseOrderId");
            let V::I(amount_minor) = super::field(&f, "amountMinor").clone() else { return Err(hand_back("charge amount")) };
            let amount = super::kit_batch10::to_paise(i128::from(amount_minor), &text("currency").unwrap_or_default(), &text("fxRate").unwrap_or_default())?;
            let line_ids = match &po {
                Some(p) => lines.iter().filter(|l| &l.po == p).map(|l| l.id.clone()).collect(),
                None => lines.iter().map(|l| l.id.clone()).collect(),
            };
            let json = |k: &str| match super::field(&f, k) {
                V::J(v) => v.clone(),
                _ => Value::Null,
            };
            charges.push(Charge {
                id: text("id").unwrap_or_default(),
                shipment: if po.is_some() { None } else { text("inboundShipmentId") },
                po,
                amount,
                recoverable: matches!(super::field(&f, "recoverable"), V::Bool(true)),
                method: text("splitMethod").unwrap_or_default(),
                line_ids,
                split_line_ids: json("splitLineIds"),
                manual: json("manualSplits"),
                row: f,
            });
        }
    }
    Ok((lines, charges))
}

/// `allocate(total, weights)`: largest remainder, earlier lines first on a tie.
fn allocate(total: i64, weights: &[i128]) -> R<Vec<i64>> {
    if total < 0 {
        return Ok(allocate(-total, weights)?.into_iter().map(|n| if n == 0 { 0 } else { -n }).collect());
    }
    let w: Vec<i128> = weights.iter().map(|x| (*x).max(0)).collect();
    let sum: i128 = w.iter().sum();
    if sum == 0 {
        return Err(hand_back("allocate with no positive weight (TS throws)"));
    }
    let t = i128::from(total);
    let mut parts: Vec<i128> = w.iter().map(|x| t * x / sum).collect();
    let mut rems: Vec<(usize, i128)> = w.iter().enumerate().map(|(i, x)| (i, t * x % sum)).collect();
    let mut left = t - parts.iter().sum::<i128>();
    rems.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    for (i, _) in rems {
        if left == 0 {
            break;
        }
        parts[i] += 1;
        left -= 1;
    }
    Ok(parts.into_iter().map(|x| x as i64).collect())
}

fn basis(method: &str, lines: &[&Line]) -> Vec<i128> {
    match method {
        "by_weight" => lines.iter().map(|l| i128::from(l.weight.unwrap_or(0)) * i128::from(l.quantity)).collect(),
        "by_quantity" => lines.iter().map(|l| i128::from(l.quantity)).collect(),
        "equally" => lines.iter().map(|_| 1).collect(),
        _ => lines.iter().map(|l| i128::from(l.goods)).collect(),
    }
}

fn by_basis(c: &Charge, lines: &[&Line], method: &str, warnings: &mut Vec<V>) -> R<Alloc> {
    let mut weights = basis(method, lines);
    let mut used = method;
    if weights.iter().all(|w| *w <= 0) {
        warnings.push(V::obj().set("code", "zero_basis").set("chargeId", c.id.clone()).build());
        weights = basis("by_quantity", lines);
        used = "by_quantity";
    }
    let parts = allocate(c.amount, &weights)?;
    Ok(Alloc { method: used.to_string(), splits: lines.iter().zip(parts).map(|(l, p)| (l.id.clone(), p)).collect() })
}

fn split_charge(c: &Charge, all: &[Line], warnings: &mut Vec<V>) -> R<Alloc> {
    let reached: Vec<&Line> = all.iter().filter(|l| c.line_ids.contains(&l.id)).collect();
    if reached.is_empty() {
        warnings.push(V::obj().set("code", "no_lines").set("chargeId", c.id.clone()).build());
        return Ok(Alloc { method: c.method.clone(), splits: vec![] });
    }
    let lines: Vec<&Line> = reached.iter().copied().filter(|l| !l.free).collect();
    if lines.is_empty() {
        warnings.push(V::obj().set("code", "only_free_lines").set("chargeId", c.id.clone()).build());
        return Ok(Alloc { method: c.method.clone(), splits: vec![] });
    }
    match c.method.as_str() {
        "manual" => {
            let given: Vec<(String, f64)> = match &c.manual {
                Value::Null => vec![],
                Value::Array(xs) => xs
                    .iter()
                    .map(|x| Some((x.get("lineId")?.as_str()?.to_string(), x.get("amountPaise")?.as_f64()?)))
                    .collect::<Option<Vec<_>>>()
                    .ok_or_else(|| hand_back("manual split JS reads differently"))?,
                _ => return Err(hand_back("manual splits not a list")),
            };
            let got: f64 = given.iter().map(|g| g.1).sum();
            let fits = given.iter().all(|(id, amt)| lines.iter().any(|l| &l.id == id) || (c.line_ids.contains(id) && *amt == 0.0));
            if fits && got == c.amount as f64 {
                if given.iter().any(|g| g.1.fract() != 0.0) {
                    return Err(hand_back("fractional manual split"));
                }
                let by = |id: &str| given.iter().rev().find(|g| g.0 == id).map(|g| g.1 as i64).unwrap_or(0);
                return Ok(Alloc { method: "manual".into(), splits: lines.iter().map(|l| (l.id.clone(), by(&l.id))).collect() });
            }
            if got.fract() != 0.0 {
                return Err(hand_back("fractional manual split"));
            }
            warnings.push(V::obj().set("code", "manual_mismatch").set("chargeId", c.id.clone()).set("expectedPaise", c.amount).set("gotPaise", got as i64).build());
            by_basis(c, &lines, "by_value", warnings)
        }
        "specific_lines" => {
            let picked: Vec<String> = match &c.split_line_ids {
                Value::Null => vec![],
                Value::Array(xs) => xs.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
                _ => return Err(hand_back("split lines not a list")),
            };
            let chosen: Vec<&Line> = lines.iter().copied().filter(|l| picked.contains(&l.id)).collect();
            if chosen.is_empty() {
                warnings.push(V::obj().set("code", "no_selected_lines").set("chargeId", c.id.clone()).build());
                return by_basis(c, &lines, "by_value", warnings);
            }
            let alloc = by_basis(c, &chosen, "by_value", warnings)?;
            Ok(Alloc { method: "specific_lines".into(), splits: lines.iter().map(|l| (l.id.clone(), alloc.splits.iter().find(|s| s.0 == l.id).map(|s| s.1).unwrap_or(0))).collect() })
        }
        "by_weight" => {
            let missing: Vec<V> = lines.iter().filter(|l| !l.weight.is_some_and(|w| w > 0)).map(|l| V::S(l.id.clone())).collect();
            if !missing.is_empty() {
                warnings.push(V::obj().set("code", "missing_weight").set("chargeId", c.id.clone()).set("lineIds", V::A(missing)).build());
                return by_basis(c, &lines, "by_value", warnings);
            }
            by_basis(c, &lines, "by_weight", warnings)
        }
        "by_value" | "by_quantity" | "equally" => by_basis(c, &lines, &c.method, warnings),
        _ => Err(hand_back("unknown split method")),
    }
}

/// `computeLandedCosts`.
pub(super) fn compute(lines: &[Line], charges: &[Charge]) -> R<(Vec<LineCost>, Vec<Alloc>, Vec<V>)> {
    let mut warnings = Vec::new();
    let mut allocs = Vec::new();
    for c in charges {
        allocs.push(split_charge(c, lines, &mut warnings)?);
    }
    let mut cost: HashMap<&str, i64> = HashMap::new();
    let mut rec: HashMap<&str, i64> = HashMap::new();
    for (c, a) in charges.iter().zip(&allocs) {
        let target = if c.recoverable { &mut rec } else { &mut cost };
        for (lid, amt) in &a.splits {
            *target.entry(lid.as_str()).or_insert(0) += amt;
        }
    }
    let mut out = Vec::new();
    for l in lines {
        let charges_p = cost.get(l.id.as_str()).copied().unwrap_or(0);
        let total = l.goods + charges_p;
        let unit = if l.quantity > 0 { super::kit_batch10::div_round(i128::from(total), i128::from(l.quantity)) } else { 0 };
        if i128::from(total).abs() > SAFE {
            return Err(hand_back("paise past 2^53"));
        }
        out.push(LineCost { goods: l.goods, charges: charges_p, recoverable: rec.get(l.id.as_str()).copied().unwrap_or(0), landed_total: total, landed_unit: (unit as i64).max(0) });
    }
    Ok((out, allocs, warnings))
}

/// `previewCosts`.
async fn preview(ctx: &Ctx<'_>, po: Option<Uuid>, shipment: Option<Uuid>) -> R<V> {
    let g = costing_group(ctx, po, shipment).await?;
    let (lines, charges) = load_costing(ctx, &g).await?;
    let (costs, allocs, warnings) = compute(&lines, &charges)?;
    let mut variants: Vec<Uuid> = Vec::new();
    for l in &lines {
        if !variants.contains(&l.variant) {
            variants.push(l.variant);
        }
    }
    let details = super::kit_batch10::line_details(ctx, &variants).await?;
    let mut on_hand: HashMap<Uuid, i64> = HashMap::new();
    let mut cur_cost: HashMap<Uuid, V> = HashMap::new();
    if !variants.is_empty() {
        for r in query_c(ctx, r#"select "variant_id", coalesce(sum("inventory_level"."on_hand"), 0)::int8 from "inventory_level" where "inventory_level"."variant_id" = any($1) group by "inventory_level"."variant_id""#, &[&variants]).await? {
            on_hand.insert(r.get(0), r.get(1));
        }
        for r in query_c(ctx, r#"select "id", "cost_paise" from "variant" where "variant"."id" = any($1)"#, &[&variants]).await? {
            cur_cost.insert(r.get(0), super::cell(&r, 1));
        }
    }
    let detail = |v: &Uuid, k: &str| details.get(&v.to_string()).and_then(|d| d.iter().find(|(x, _)| x == k)).map(|(_, v)| v.clone());
    let mut line_out = Vec::new();
    let mut goods_total = 0i64;
    for (l, c) in lines.iter().zip(&costs) {
        goods_total += c.goods;
        line_out.push(
            V::obj()
                .set("lineId", l.id.clone())
                .set("purchaseOrderId", l.po.clone())
                .set("purchaseOrderNumber", l.po_number)
                .set("variantId", l.variant.to_string())
                .set("productTitle", detail(&l.variant, "productTitle").filter(|v| !matches!(v, V::Null)).unwrap_or(V::S(String::new())))
                .set("variantTitle", detail(&l.variant, "variantTitle").filter(|v| !matches!(v, V::Null)).unwrap_or(V::S(String::new())))
                .set("sku", detail(&l.variant, "sku").unwrap_or(V::Null))
                .set("imageUrl", detail(&l.variant, "imageUrl").unwrap_or(V::Null))
                .set("quantity", l.quantity)
                .set("received", l.received)
                .set("rejected", l.rejected)
                .set("weightGrams", l.weight)
                .set("kind", l.kind.clone())
                .set("free", l.free)
                .set("goodsPaise", c.goods)
                .set("chargesPaise", c.charges)
                .set("recoverablePaise", c.recoverable)
                .set("landedUnitPaise", c.landed_unit)
                .set("currentCostPaise", cur_cost.get(&l.variant).cloned().unwrap_or(V::Null))
                .set("onHand", on_hand.get(&l.variant).copied().unwrap_or(0))
                .build(),
        );
    }
    let mut charge_out = Vec::new();
    let (mut cost_ch, mut rec_ch, mut gst) = (0i64, 0i64, 0i64);
    for (c, a) in charges.iter().zip(&allocs) {
        let f = |k: &str| super::field(&c.row, k).clone();
        let gst_p = match f("gstPaise") {
            V::I(n) => n,
            _ => return Err(hand_back("gst paise")),
        };
        gst += gst_p;
        if c.recoverable {
            rec_ch += c.amount;
        } else {
            cost_ch += c.amount;
        }
        charge_out.push(
            V::obj()
                .set("id", c.id.clone())
                .set("purchaseOrderId", c.po.clone())
                .set("inboundShipmentId", c.shipment.clone())
                .set("kind", f("kind"))
                .set("amountMinor", f("amountMinor"))
                .set("currency", f("currency"))
                .set("fxRate", f("fxRate"))
                .set("amountPaise", c.amount)
                .set("gstPaise", gst_p)
                .set("recoverable", c.recoverable)
                .set("splitMethod", c.method.clone())
                .set("appliedMethod", a.method.clone())
                .set("splitLineIds", V::J(c.split_line_ids.clone()))
                .set("manualSplits", V::J(c.manual.clone()))
                .set("payee", f("payee"))
                .set("note", f("note"))
                .set("incurredAt", f("incurredAt"))
                .set("splits", V::A(a.splits.iter().map(|(l, p)| V::obj().set("lineId", l.clone()).set("amountPaise", *p).build()).collect()))
                .build(),
        );
    }
    let landed: i64 = costs.iter().map(|c| c.landed_total).sum();
    Ok(V::obj()
        .set("shipmentId", g.shipment.map(|s| s.to_string()))
        .set("lines", V::A(line_out))
        .set("charges", V::A(charge_out))
        .set("warnings", V::A(warnings))
        .set(
            "totals",
            V::obj().set("goodsPaise", goods_total).set("costChargesPaise", cost_ch).set("recoverablePaise", rec_ch).set("gstPaise", gst).set("landedPaise", landed).build(),
        )
        .build())
}

/// `purchaseOrders.costs`.
pub async fn purchase_order_costs(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let po = id(&i.uuid("id")?)?;
    preview(ctx, Some(po), None).await
}

/// `inboundShipments.costs`.
pub async fn inbound_shipment_costs(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let s = id(&i.uuid("id")?)?;
    preview(ctx, None, Some(s)).await
}
