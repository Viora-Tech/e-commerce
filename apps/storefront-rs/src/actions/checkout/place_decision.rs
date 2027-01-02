//! `POST /rs/actions/checkout/place-decision`: what checkout's Pay press would DECIDE, computed
//! read only (Rust checkout step 11, shadow). Next asks it beside every real Pay press with
//! `STOREFRONT_RS_PLACE_ORDER_SHADOW=1` (`lib/storefront-rs/place-order-shadow.ts`) and, once
//! TS has placed, replayed or refused the order, logs `same` / `differs` with the money figures
//! and refusal reasons. Nothing here writes, locks, starts a payment or calls anyone: it runs on
//! the caller's read-only snapshot, which is always rolled back.
//!
//! The decision is one of:
//! - `order` / `draft`: placeOrder would write an order (or a checkout draft, the unpaid online
//!   order kept as `#D<n>`): its money (subtotal, discount, shipping, payment fee or discount, GST
//!   split, total), the way to pay, the draft's hold and whether an open draft is written again,
//!   and the payment attempt the gateway would be started with (provider, amount).
//! - `refused`: the error code TS would throw, plus what tells the shopper's message apart
//!   (`sub`: the checkout rule, the fields, the duplicate's kind, what rose, the code's reason) and
//!   the amount it names.
//! - `replay`: the cart was already converted (a double submit): TS gives the same order back
//!   (`lockCartOrReplay`), and starts its gateway only when the attempt is still `created`.
//!
//! With `order` / `draft`, `gateway.start` and `gateway.params` are what TS would ask the gateway
//! when it starts the payment (gateway_start.rs): the common request and the gateway's own create
//! call, as masked views (no name, phone, email, IP, address or key; ids and numbers as shapes).
//!
//! Handed back (501 + `x-rs-fallback`): everything place_plan.rs hands back, and the cart's
//! order waiting to be written again with another way to pay (`orderAwaitingAnotherMethod`,
//! which TS rewrites in place).
use super::super::db::WTx;
use super::back_start::{unpaid_checkout_attempt, Checkout, Pay};
use super::gateway_start::{self, Addr, Line, Start};
use super::handoff::{primary_store_hostname, storefront_origin};
use super::methods::Settings;
use super::pay_settings::parse_payment_settings;
use super::place_plan::{self, Plan};
use crate::AnyErr;
use serde_json::{json, Value};
use uuid::Uuid;

/// `KEYS_REFUSED_PREFIX` (packages/payments/src/failure-reasons.ts), with its curly apostrophe.
const KEYS_REFUSED_PREFIX: &str = "The payment gateway rejected the store\u{2019}s API keys";
/// `PREFIX` and `RETURNED_WHYS` (payments/returned-unpaid.ts).
const RETURNED_PREFIX: &str = "The shopper went back to checkout without paying";
const RETURNED_WHYS: [&str; 4] = ["declined", "timeout", "checking", "unfinished"];
/// `SPLIT_TENDER_PROVIDERS`.
const SPLIT_TENDER: [&str; 2] = ["gift_card", "store_credit"];
/// Ways to pay with no gateway session: cash on delivery, bank transfer.
const OFFLINE: [&str; 2] = ["cod", "manual"];

/// `returnedWhy`: `^<PREFIX> \((declined|timeout|checking|unfinished)\)`.
pub fn returned_why(error: Option<&str>) -> Option<&'static str> {
    let rest = error?.strip_prefix(RETURNED_PREFIX)?.strip_prefix(" (")?;
    RETURNED_WHYS.into_iter().find(|w| rest.strip_prefix(w).is_some_and(|r| r.starts_with(')')))
}

/// `isKeysRefusedError`.
pub fn keys_refused(error: Option<&str>) -> bool {
    error.is_some_and(|e| e.starts_with(KEYS_REFUSED_PREFIX))
}

/// The cart's earlier order, as `lockCartOrReplay` and `orderAwaitingAnotherMethod` read it.
pub struct Earlier {
    pub id: Uuid,
    pub order: Checkout,
    /// Every payment row, newest first (`orderBy(desc(attempt), desc(id))`), with its `error`.
    pub pays: Vec<(Pay, Option<String>)>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Replay {
    /// TS writes the order again with the way to pay picked now: not decided here.
    Rewrite,
    /// The same order back. `attempt`: the newest non split-tender payment (provider, status).
    Same { order: Uuid, draft: bool, attempt: Option<(String, String)> },
}

/// What `placeOrder` does with a converted cart that has an order: rewrite it
/// (`orderAwaitingAnotherMethod`: an unpaid checkout whose newest attempt failed or was cancelled
/// and was marked as come back unpaid, or failed on the store's keys), else replay it.
pub fn replay_of(e: &Earlier) -> Replay {
    let pays: Vec<Pay> = e.pays.iter().map(|(p, _)| p.clone()).collect();
    if let Some(latest) = unpaid_checkout_attempt(&e.order, &pays) {
        let at = pays.iter().position(|p| std::ptr::eq(p, latest)).unwrap_or(0);
        let error = e.pays.get(at).and_then(|(_, err)| err.as_deref());
        let failed = latest.status == "failed";
        if (failed || latest.status == "cancelled") && (returned_why(error).is_some() || (failed && keys_refused(error))) {
            return Replay::Rewrite;
        }
    }
    let attempt = e.pays.iter().map(|(p, _)| p).find(|p| !SPLIT_TENDER.contains(&p.provider.as_str())).map(|p| (p.provider.clone(), p.status.clone()));
    Replay::Same { order: e.id, draft: e.order.status == "draft", attempt }
}

/// The decision for a replayed cart.
fn replay_answer(order: Uuid, draft: bool, attempt: Option<(String, String)>) -> Value {
    json!({
        "outcome": "replay",
        "orderId": order.to_string(),
        "draft": draft,
        // `payPlacedOrder`: the gateway is started only for an attempt still `created`.
        "startsGateway": attempt.as_ref().is_some_and(|a| a.1 == "created"),
        "attempt": attempt.map(|(provider, status)| json!({ "provider": provider, "status": status })),
    })
}

/// A whole number of paise as JSON (`12.0` from the GST maths → `12`); anything else as it is.
fn paise(v: Option<&Value>) -> Value {
    match v.and_then(Value::as_f64) {
        Some(n) if n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 => json!(n as i64),
        Some(n) => json!(n),
        None => Value::Null,
    }
}

fn text_of(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str).map(String::from)
}

/// What tells TS's refusals apart for the shopper's message: `{code, sub, amountPaise}`.
/// - `CHECKOUT_RULE`: the rule; `contact` names its fields, sorted (`contact:email,phone`);
///   the minimum order's shortfall or the COD limit as the amount.
/// - `DUPLICATE_CHECKOUT`: `unpaid` or `placed`.
/// - `TOTAL_WENT_UP`: `total` or `payNow`, with the figure that rose.
/// - `DISCOUNT_CODE_REFUSED`: the engine's reason.
pub fn refusal_of(code: &str, detail: &Value) -> Value {
    let (sub, amount) = match code {
        "CHECKOUT_RULE" => {
            let rule = text_of(detail.get("rule")).unwrap_or_default();
            let sub = if rule == "contact" {
                let mut fields: Vec<String> = detail.get("fields").and_then(Value::as_array).map(|a| a.iter().filter_map(|f| f.as_str().map(String::from)).collect()).unwrap_or_default();
                fields.sort();
                fields.dedup();
                format!("contact:{}", fields.join(","))
            } else {
                rule
            };
            (Some(sub), paise(detail.get("amountPaise")))
        }
        "DUPLICATE_CHECKOUT" => (text_of(detail.get("kind")), Value::Null),
        "TOTAL_WENT_UP" => {
            let rose = text_of(detail.get("rose"));
            let figure = if rose.as_deref() == Some("payNow") { detail.get("payNowPaise") } else { detail.get("totalPaise") };
            (rose, paise(figure))
        }
        "DISCOUNT_CODE_REFUSED" => (text_of(detail.get("reason")), Value::Null),
        _ => (None, Value::Null),
    };
    json!({ "code": code, "sub": sub, "amountPaise": amount })
}

/// The decision from place_plan.rs's answer (a plan or a refusal).
pub fn decide(answer: &Value) -> Value {
    if let Some(r) = answer.get("refused").filter(|r| !r.is_null()) {
        let code = r.get("code").and_then(Value::as_str).unwrap_or("");
        return json!({ "outcome": "refused", "refusal": refusal_of(code, r.get("detail").unwrap_or(&Value::Null)) });
    }
    let o = answer.get("order").cloned().unwrap_or(Value::Null);
    let tax = o.get("tax").cloned().unwrap_or(Value::Null);
    let method = text_of(o.get("paymentMethod")).unwrap_or_default();
    let draft = answer.get("draft").filter(|d| !d.is_null());
    let attempt = answer.get("attempt").filter(|a| !a.is_null());
    json!({
        "outcome": if o.get("status").and_then(Value::as_str) == Some("draft") { "draft" } else { "order" },
        "money": {
            "subtotalPaise": paise(o.get("subtotalPaise")),
            "discountPaise": paise(o.get("discountPaise")),
            "shippingPaise": paise(o.get("shippingPaise")),
            "adjustmentPaise": paise(o.get("paymentAdjustmentPaise")),
            "taxPaise": paise(tax.get("taxPaise")),
            "cgstPaise": paise(tax.get("cgstPaise")),
            "sgstPaise": paise(tax.get("sgstPaise")),
            "igstPaise": paise(tax.get("igstPaise")),
            "totalPaise": paise(o.get("totalPaise")),
        },
        "paymentMethod": method,
        "draft": draft.map(|d| json!({
            "holdMinutes": paise(d.get("holdMinutes")),
            "reuse": d.get("reuseId").is_some_and(|r| !r.is_null()),
        })),
        // What `payPlacedOrder` starts: the attempt placeOrder records (`created`).
        "gateway": attempt.map(|a| json!({
            "provider": text_of(a.get("provider")),
            "amountPaise": paise(a.get("amountPaise")),
            "offline": OFFLINE.contains(&method.as_str()),
        })),
    })
}

/// The cart's earlier order when the cart is converted (`lockCartOrReplay`, read only: TS holds
/// the cart row lock; this reads one snapshot). None: not converted, no such cart, or converted
/// without an order (TS then refuses it as not open, which the plan answers).
async fn earlier_order(tx: &WTx<'_>, cart: Uuid) -> Result<Option<Earlier>, AnyErr> {
    let c = tx.query("select status from cart where store_id = $1 and id = $2", &[&tx.store, &cart]).await?;
    if c.first().map(|r| r.get::<_, String>(0)).as_deref() != Some("converted") {
        return Ok(None);
    }
    let rows = tx
        .query(
            "select id, cart_id, number, status, draft_source, draft_expired_at is not null, checkout_paid_at is not null, fulfillment_status \
             from \"order\" where store_id = $1 and cart_id = $2",
            &[&tx.store, &cart],
        )
        .await?;
    let Some(r) = rows.first() else { return Ok(None) };
    let id: Uuid = r.get(0);
    let order = Checkout {
        cart_id: r.get(1),
        number: r.get(2),
        status: r.get(3),
        draft_source: r.get(4),
        draft_expired: r.get(5),
        checkout_paid: r.get(6),
        fulfillment_status: r.get(7),
    };
    let pays = tx
        .query(
            "select provider, status, purpose, refund_needed, checkout_session, error from payment \
             where store_id = $1 and order_id = $2 order by attempt desc, id desc",
            &[&tx.store, &id],
        )
        .await?
        .iter()
        .map(|r| {
            let pay = Pay {
                provider: r.get(0),
                status: r.get(1),
                purpose: r.get(2),
                refund_needed: r.get(3),
                has_session: r.get::<_, Option<Value>>(4).is_some_and(|v| !v.is_null()),
            };
            (pay, r.get::<_, Option<String>>(5))
        })
        .collect();
    Ok(Some(Earlier { id, order, pays }))
}

/// `decide`'s answer with what the gateway start would send (`gateway.start`, `gateway.params`).
pub fn with_start(mut decision: Value, start: Option<&Start>) -> Value {
    if let (Some(s), Some(g)) = (start, decision.get_mut("gateway").and_then(Value::as_object_mut)) {
        g.insert("start".into(), gateway_start::start_view(s));
        g.insert("params".into(), gateway_start::params_view(s).unwrap_or(Value::Null));
    }
    decision
}

/// The delivery address the order will point at (`upsertCheckoutCustomer`: the checkout's name and
/// address; the country is India, as place_plan.rs hands back any other).
pub fn checkout_addr(checkout: Option<&Value>) -> Option<Addr> {
    let co = checkout.filter(|c| c.is_object())?;
    let a = co.get("address").filter(|a| a.is_object())?;
    let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    Some(Addr {
        name: text(co, "name"),
        line1: text(a, "line1"),
        line2: a.get("line2").and_then(Value::as_str).map(String::from),
        city: text(a, "city"),
        state: text(a, "stateCode"),
        postal: text(a, "pincode"),
        country: "IN".into(),
    })
}

/// The facts `paymentRequestFor` would build the start from, once the planned order is written.
/// None when the plan records no payment attempt.
async fn start_facts(tx: &WTx<'_>, input: &Value, plan: &Value) -> Result<Option<Start>, AnyErr> {
    let Some(attempt) = plan.get("attempt").filter(|a| a.is_object()) else { return Ok(None) };
    let provider = text_of(attempt.get("provider")).unwrap_or_default();
    let order = plan.get("order").cloned().unwrap_or(Value::Null);
    // `createPaymentAttempt`: the next number after the order's newest gateway attempt.
    let reuse = plan.get("draft").and_then(|d| d.get("reuseId")).and_then(Value::as_str).and_then(|u| Uuid::parse_str(u).ok());
    let before: i32 = match reuse {
        Some(id) => {
            let split: Vec<&str> = SPLIT_TENDER.to_vec();
            tx.query("select coalesce(max(attempt), 0)::int4 from payment where order_id = $1 and provider <> all($2)", &[&id, &split]).await?[0].get(0)
        }
        None => 0,
    };
    // `shopperIp ?? order.tracking.ip` (the order keeps the cart's tracking).
    let ip = match input.get("shopperIp").and_then(Value::as_str) {
        Some(ip) => Some(ip.to_string()),
        None => match input.get("cartId").and_then(Value::as_str).and_then(|c| Uuid::parse_str(c).ok()) {
            Some(cart) => tx.query("select tracking->>'ip' from cart where id = $1", &[&cart]).await?.first().and_then(|r| r.get::<_, Option<String>>(0)),
            None => None,
        },
    };
    let planned: Vec<&Value> = plan.get("lines").and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    let ids: Vec<Uuid> = planned.iter().filter_map(|l| l.get("variantId").and_then(Value::as_str).and_then(|v| Uuid::parse_str(v).ok())).collect();
    let skus: Vec<(Uuid, Option<String>)> = tx.query("select id, sku from variant where id = any($1)", &[&ids]).await?.iter().map(|r| (r.get(0), r.get(1))).collect();
    let lines = planned
        .iter()
        .map(|l| {
            let id = l.get("variantId").and_then(Value::as_str).and_then(|v| Uuid::parse_str(v).ok());
            Line {
                title: text_of(l.get("title")).unwrap_or_default(),
                variant_title: text_of(l.get("variantTitle")),
                quantity: l.get("quantity").and_then(Value::as_i64).unwrap_or(0),
                unit: l.get("unitPricePaise").and_then(Value::as_i64).unwrap_or(0),
                sku: skus.iter().find(|(v, _)| Some(*v) == id).and_then(|(_, s)| s.clone()),
            }
        })
        .collect();
    let st = tx.query("select name, payments from store where id = $1", &[&tx.store]).await?;
    let name: Option<String> = st.first().and_then(|r| r.get(0));
    let payments: Option<Value> = st.first().and_then(|r| r.get(1));
    let settings = Settings { j: parse_payment_settings(payments.as_ref()) };
    let (merchant_name, methods, capture_manual) = gateway_start::gateway_options(&provider, name.as_deref(), &settings);
    // `storefrontOriginFor(…, process.env.STOREFRONT_URL ?? 'http://localhost:3100')`.
    let fallback = std::env::var("STOREFRONT_URL").unwrap_or_else(|_| "http://localhost:3100".into());
    let origin = storefront_origin(primary_store_hostname(tx).await?.as_deref(), &fallback).ok();
    Ok(Some(Start {
        provider,
        amount: attempt.get("amountPaise").and_then(Value::as_i64).unwrap_or(0),
        draft: order.get("status").and_then(Value::as_str) == Some("draft"),
        attempt: i64::from(before) + 1,
        email: text_of(order.get("email")),
        phone: text_of(order.get("phone")),
        ip,
        ship: checkout_addr(input.get("checkout")),
        lines,
        origin,
        merchant_name,
        methods,
        capture_manual,
    }))
}

/// The decision for this placeOrder input, on the caller's read-only snapshot.
pub async fn place_decision(tx: &WTx<'_>, input: &Value) -> Result<Plan, AnyErr> {
    let Some(cart) = input.get("cartId").and_then(Value::as_str).and_then(|c| Uuid::parse_str(c).ok()) else {
        return Ok(Plan::Fallback("no cart id"));
    };
    if let Some(e) = earlier_order(tx, cart).await? {
        return Ok(match replay_of(&e) {
            Replay::Rewrite => Plan::Fallback("rewrite with another way to pay"),
            Replay::Same { order, draft, attempt } => Plan::Answer(replay_answer(order, draft, attempt)),
        });
    }
    Ok(match place_plan::place_plan(tx, input).await? {
        Plan::Answer(v) => {
            let start = if v.get("refused").is_some_and(|r| !r.is_null()) { None } else { start_facts(tx, input, &v).await? };
            Plan::Answer(with_start(decide(&v), start.as_ref()))
        }
        Plan::Fallback(why) => Plan::Fallback(why),
    })
}

#[cfg(test)]
mod tests {
    use super::super::gst::compute_order_gst_full;
    use super::super::place_plan::{cod_refusal, discount_capped, order_total, shipping_after_waiver, shown_total_refusal, stale_line};
    use super::super::summary::adjustment_paise;
    use super::*;

    fn checkout(status: &str) -> Checkout {
        Checkout {
            cart_id: Some(Uuid::nil()),
            number: 1001,
            status: status.into(),
            draft_source: (status == "draft").then(|| "checkout".into()),
            draft_expired: false,
            checkout_paid: false,
            fulfillment_status: "unfulfilled".into(),
        }
    }

    fn pay(provider: &str, status: &str, error: Option<&str>) -> (Pay, Option<String>) {
        (Pay { provider: provider.into(), status: status.into(), purpose: "order".into(), refund_needed: false, has_session: true }, error.map(String::from))
    }

    fn earlier(status: &str, pays: Vec<(Pay, Option<String>)>) -> Earlier {
        Earlier { id: Uuid::from_u128(7), order: checkout(status), pays }
    }

    // ---- replay (idempotent double submit) ----

    #[test]
    fn double_submit_gets_the_same_order_and_starts_a_created_attempt_once() {
        let e = earlier("open", vec![pay("razorpay", "created", None)]);
        let first = replay_of(&e);
        assert_eq!(first, Replay::Same { order: Uuid::from_u128(7), draft: false, attempt: Some(("razorpay".into(), "created".into())) });
        // Asked again, the same answer: nothing in the decision moves.
        assert_eq!(replay_of(&e), first);
        let Replay::Same { order, draft, attempt } = first else { panic!() };
        let a = replay_answer(order, draft, attempt);
        assert_eq!(a["outcome"], "replay");
        assert_eq!(a["startsGateway"], true);
        // Already out with the gateway: the same session back, no second start.
        let e = earlier("open", vec![pay("razorpay", "pending", None)]);
        let Replay::Same { order, draft, attempt } = replay_of(&e) else { panic!() };
        assert_eq!(replay_answer(order, draft, attempt)["startsGateway"], false);
    }

    #[test]
    fn replay_skips_split_tender_rows_and_answers_drafts() {
        let mut gift = pay("gift_card", "captured", None);
        gift.0.purpose = "order".into();
        let e = earlier("draft", vec![gift.clone(), pay("cashfree", "created", None)]);
        assert_eq!(replay_of(&e), Replay::Same { order: Uuid::from_u128(7), draft: true, attempt: Some(("cashfree".into(), "created".into())) });
        // Paid in full by cards: no provider attempt, nothing to start.
        let e = earlier("open", vec![gift]);
        let Replay::Same { order, draft, attempt } = replay_of(&e) else { panic!() };
        let a = replay_answer(order, draft, attempt);
        assert_eq!(a["attempt"], Value::Null);
        assert_eq!(a["startsGateway"], false);
    }

    #[test]
    fn come_back_unpaid_or_keys_refused_is_rewritten_not_replayed() {
        let back = "The shopper went back to checkout without paying (timeout): took too long";
        assert_eq!(replay_of(&earlier("open", vec![pay("razorpay", "cancelled", Some(back))])), Replay::Rewrite);
        assert_eq!(replay_of(&earlier("draft", vec![pay("razorpay", "failed", Some(back))])), Replay::Rewrite);
        let keys = "The payment gateway rejected the store\u{2019}s API keys (bad key). Re-enter them in Settings \u{2192} Payments.";
        assert_eq!(replay_of(&earlier("open", vec![pay("razorpay", "failed", Some(keys))])), Replay::Rewrite);
        // Keys refused counts only on a failed attempt.
        assert!(matches!(replay_of(&earlier("open", vec![pay("razorpay", "cancelled", Some(keys))])), Replay::Same { .. }));
        // A plain decline is not marked: replayed (the shopper retries on the order's page).
        assert!(matches!(replay_of(&earlier("open", vec![pay("razorpay", "failed", Some("declined"))])), Replay::Same { .. }));
        // Cash on delivery is never an unpaid checkout.
        assert!(matches!(replay_of(&earlier("open", vec![pay("cod", "failed", Some(back))])), Replay::Same { .. }));
        // A paid order is never rewritten.
        let paid = vec![pay("razorpay", "captured", None), pay("razorpay", "failed", Some(back))];
        assert!(matches!(replay_of(&earlier("open", paid)), Replay::Same { .. }));
        // An expired checkout draft is not reopened.
        let mut e = earlier("draft", vec![pay("razorpay", "failed", Some(back))]);
        e.order.draft_expired = true;
        assert!(matches!(replay_of(&e), Replay::Same { .. }));
    }

    #[test]
    fn returned_mark_is_read_exactly() {
        assert_eq!(returned_why(Some("The shopper went back to checkout without paying (declined)")), Some("declined"));
        assert_eq!(returned_why(Some("The shopper went back to checkout without paying (checking): x")), Some("checking"));
        assert_eq!(returned_why(Some("The shopper went back to checkout without paying (other)")), None);
        assert_eq!(returned_why(Some("The shopper went back to checkout without paying (declinedx)")), None);
        assert_eq!(returned_why(Some("x The shopper went back to checkout without paying (declined)")), None);
        assert_eq!(returned_why(None), None);
        // The straight apostrophe is not the mark.
        assert!(!keys_refused(Some("The payment gateway rejected the store's API keys (x)")));
        assert!(!keys_refused(None));
    }

    // ---- the decision from a plan ----

    fn plan(method: &str, status: &str, money: [i64; 5], tax: [f64; 4], draft: Value) -> Value {
        let [sub, disc, ship, adj, total] = money;
        json!({
            "refused": null,
            "order": {
                "status": status, "subtotalPaise": sub, "discountPaise": disc, "shippingPaise": ship,
                "paymentAdjustmentPaise": adj, "totalPaise": total, "paymentMethod": method,
                "tax": { "taxPaise": tax[0], "cgstPaise": tax[1], "sgstPaise": tax[2], "igstPaise": tax[3] },
                "email": "a@b.in", "phone": "9876543210",
            },
            "draft": draft,
            "attempt": { "provider": method, "amountPaise": total },
        })
    }

    #[test]
    fn decision_carries_money_method_draft_and_gateway_but_no_contact() {
        let d = decide(&plan("razorpay", "draft", [100_000, 10_000, 5_000, -900, 94_100], [14354.0, 7177.0, 7177.0, 0.0], json!({ "holdMinutes": 30.0, "reuseId": null })));
        assert_eq!(d["outcome"], "draft");
        assert_eq!(d["money"]["totalPaise"], 94_100);
        assert_eq!(d["money"]["cgstPaise"], 7177);
        assert_eq!(d["money"]["adjustmentPaise"], -900);
        assert_eq!(d["draft"], json!({ "holdMinutes": 30, "reuse": false }));
        assert_eq!(d["gateway"], json!({ "provider": "razorpay", "amountPaise": 94_100, "offline": false }));
        let text = d.to_string();
        assert!(!text.contains("a@b.in") && !text.contains("9876543210"), "no contact in the decision: {text}");
        let d = decide(&plan("cod", "open", [50_000, 0, 0, 4_900, 54_900], [0.0, 0.0, 0.0, 0.0], Value::Null));
        assert_eq!(d["outcome"], "order");
        assert_eq!(d["draft"], Value::Null);
        assert_eq!(d["gateway"]["offline"], true);
        let d = decide(&plan("razorpay", "draft", [1, 0, 0, 0, 1], [0.0; 4], json!({ "holdMinutes": 30, "reuseId": "0190" })));
        assert_eq!(d["draft"]["reuse"], true);
    }

    #[test]
    fn the_decision_carries_the_gateway_start_masked() {
        let checkout = json!({
            "name": "Asha Verma", "email": "a@b.in", "phone": "9876543210",
            "address": { "line1": "12 MG Road", "city": "Pune", "stateCode": "MH", "pincode": "411001", "countryCode": "IN" },
        });
        let ship = checkout_addr(Some(&checkout)).unwrap();
        assert_eq!((ship.name.as_str(), ship.line2.as_deref(), ship.country.as_str()), ("Asha Verma", None, "IN"));
        assert!(checkout_addr(Some(&json!({ "name": "x" }))).is_none(), "no address, no delivery address");
        assert!(checkout_addr(None).is_none());
        let start = Start {
            provider: "razorpay".into(),
            amount: 94_100,
            draft: true,
            attempt: 1,
            email: Some("a@b.in".into()),
            phone: Some("9876543210".into()),
            ip: Some("203.0.113.9".into()),
            ship: Some(ship),
            lines: vec![Line { title: "Kunai".into(), variant_title: None, quantity: 1, unit: 94_100, sku: Some("K1".into()) }],
            origin: Some("https://shop.example.in".into()),
            merchant_name: Some("Waimers".into()),
            methods: None,
            capture_manual: false,
        };
        let d = with_start(decide(&plan("razorpay", "draft", [100_000, 10_000, 5_000, -900, 94_100], [0.0; 4], json!({ "holdMinutes": 30, "reuseId": null }))), Some(&start));
        assert_eq!(d["gateway"]["provider"], "razorpay");
        assert_eq!(d["gateway"]["start"]["ref"], "draft");
        assert_eq!(d["gateway"]["start"]["amountPaise"], 94_100);
        assert_eq!(d["gateway"]["params"]["receipt"], "draft-D#");
        let text = d.to_string();
        for private in ["a@b.in", "9876543210", "Asha", "MG Road", "Pune", "411001", "203.0.113"] {
            assert!(!text.contains(private), "{private} in {text}");
        }
        // Cash on delivery: the common request, no gateway call.
        let mut cod = start.clone();
        cod.provider = "cod".into();
        let d = with_start(decide(&plan("cod", "open", [1, 0, 0, 0, 1], [0.0; 4], Value::Null)), Some(&cod));
        assert_eq!(d["gateway"]["params"], Value::Null);
        assert_eq!(d["gateway"]["start"]["provider"], "cod");
        // A refusal has no gateway to add to.
        let r = with_start(decide(&json!({ "refused": { "code": "OUT_OF_STOCK", "detail": {} } })), Some(&start));
        assert!(r.get("gateway").is_none());
    }

    #[test]
    fn refusals_name_the_reason_and_amount() {
        let r = |code: &str, detail: Value| decide(&json!({ "refused": { "code": code, "detail": detail } }))["refusal"].clone();
        assert_eq!(r("CHECKOUT_RULE", json!({ "rule": "cod_over_limit", "amountPaise": 500_000 })), json!({ "code": "CHECKOUT_RULE", "sub": "cod_over_limit", "amountPaise": 500_000 }));
        assert_eq!(r("CHECKOUT_RULE", json!({ "rule": "contact", "fields": ["phone", "email"] }))["sub"], "contact:email,phone");
        assert_eq!(r("CHECKOUT_RULE", json!({ "rule": "minimum_order", "amountPaise": 20_000 }))["amountPaise"], 20_000);
        assert_eq!(r("TOTAL_WENT_UP", json!({ "rose": "payNow", "payNowPaise": 123_400.0 })), json!({ "code": "TOTAL_WENT_UP", "sub": "payNow", "amountPaise": 123_400 }));
        assert_eq!(r("TOTAL_WENT_UP", json!({ "rose": "total", "totalPaise": 99 }))["amountPaise"], 99);
        assert_eq!(r("DUPLICATE_CHECKOUT", json!({ "kind": "unpaid", "orderId": "x" })), json!({ "code": "DUPLICATE_CHECKOUT", "sub": "unpaid", "amountPaise": null }));
        assert_eq!(r("OUT_OF_STOCK", json!({ "variantId": "v" })), json!({ "code": "OUT_OF_STOCK", "sub": null, "amountPaise": null }));
        assert_eq!(r("DISCOUNT_CODE_REFUSED", json!({ "code": "SAVE10", "reason": "once_per_customer" }))["sub"], "once_per_customer");
        assert_eq!(decide(&json!({ "refused": { "code": "OUT_OF_STOCK", "detail": {} } }))["outcome"], "refused");
    }

    // ---- the plan's own rules (pure parts of place_plan.rs) ----

    #[test]
    fn price_changed_since_the_cart_is_noticed() {
        assert!(stale_line(10_000, Some(12_000), false), "price went up");
        assert!(stale_line(10_000, Some(8_000), false), "price went down");
        assert!(!stale_line(10_000, Some(10_000), false));
        assert!(!stale_line(0, Some(500), true), "a deal's extra is priced by the deal");
        assert!(!stale_line(10_000, None, false), "no price: refused as PRICE_NOT_SET first");
    }

    #[test]
    fn discount_and_free_shipping_stack_as_ts_does() {
        // A code worth more than the goods takes the goods only.
        assert_eq!(discount_capped(Some(150_000.0), 100_000), 100_000);
        assert_eq!(discount_capped(Some(10_000.0), 100_000), 10_000);
        assert_eq!(discount_capped(None, 100_000), 0);
        // Free shipping waives a rate within its cap, not one above it.
        assert_eq!(shipping_after_waiver(Some((true, None)), 9_900), 0);
        assert_eq!(shipping_after_waiver(Some((true, Some(10_000.0))), 9_900), 0);
        assert_eq!(shipping_after_waiver(Some((true, Some(10_000.0))), 10_000), 0);
        assert_eq!(shipping_after_waiver(Some((true, Some(10_000.0))), 10_001), 10_001);
        assert_eq!(shipping_after_waiver(Some((false, None)), 9_900), 9_900);
        assert_eq!(shipping_after_waiver(None, 9_900), 9_900);
        // 10% off ₹1,000, a 2% UPI discount on what is left, ₹50 shipping.
        let discounted = 100_000 - discount_capped(Some(10_000.0), 100_000);
        let upi = adjustment_paise(discounted as f64, Some(&json!({ "type": "percent", "value": -200 }))) as i64;
        assert_eq!(upi, -1_800);
        assert_eq!(order_total(discounted, upi, 5_000), 93_200);
        // A COD fee on top; a fee never pushes goods below zero.
        assert_eq!(order_total(discounted, 4_900, 0), 94_900);
        assert_eq!(order_total(0, -1_800, 5_000), 5_000);
    }

    #[test]
    fn cod_limits_and_blocked_pin_codes() {
        let cod = json!({ "maxOrderPaise": 500_000, "blockedPincodes": ["110001"] });
        assert_eq!(cod_refusal(Some(&cod), "110001", 100, 0), Some(json!({ "rule": "cod_blocked_pincode" })));
        assert_eq!(cod_refusal(Some(&cod), "400001", 500_000, 0), None, "at the limit is allowed");
        assert_eq!(cod_refusal(Some(&cod), "400001", 495_000, 5_001), Some(json!({ "rule": "cod_over_limit", "amountPaise": 500_000 })), "shipping counts");
        assert_eq!(cod_refusal(Some(&json!({ "maxOrderPaise": 0 })), "400001", 9_000_000, 0), None, "0 = no limit");
        assert_eq!(cod_refusal(None, "400001", 9_000_000, 0), None);
        assert_eq!(cod_refusal(Some(&json!("junk")), "400001", 9_000_000, 0), None);
    }

    #[test]
    fn a_higher_charge_than_shown_stops_the_order() {
        let shown = |t: f64, p: f64| json!({ "totalPaise": t, "payNowPaise": p });
        assert_eq!(shown_total_refusal(Some(&shown(1_000.0, 1_000.0)), 1_000), None);
        assert_eq!(shown_total_refusal(Some(&shown(1_200.0, 1_200.0)), 1_000), None, "lower is fine");
        assert_eq!(shown_total_refusal(Some(&shown(999.0, 1_000.0)), 1_000), Some(json!({ "rose": "total", "totalPaise": 1_000 })));
        assert_eq!(shown_total_refusal(Some(&shown(1_000.0, 900.0)), 1_000).map(|v| v["rose"].clone()), Some(json!("payNow")));
        // Figures that are not whole paise check nothing (an older page).
        assert_eq!(shown_total_refusal(Some(&shown(1.5, 1.0)), 1_000), None);
        assert_eq!(shown_total_refusal(Some(&json!({ "totalPaise": 1 })), 1_000), None);
        assert_eq!(shown_total_refusal(Some(&json!(5)), 1_000), None);
        assert_eq!(shown_total_refusal(None, 1_000), None);
    }

    #[test]
    fn gst_within_the_state_splits_and_across_states_is_igst() {
        // ₹1,180 at 18% inclusive: ₹180 of tax.
        let intra = compute_order_gst_full(&[(118_000.0, 18.0)], 118_000.0, Some(0.0), Some("MH"), Some("MH"));
        assert_eq!(intra.g.tax, 18_000.0);
        assert_eq!((intra.g.cgst, intra.g.sgst, intra.g.igst), (9_000.0, 9_000.0, 0.0));
        let inter = compute_order_gst_full(&[(118_000.0, 18.0)], 118_000.0, Some(0.0), Some("KA"), Some("MH"));
        assert_eq!(inter.g.tax, 18_000.0);
        assert_eq!((inter.g.cgst, inter.g.sgst, inter.g.igst), (0.0, 0.0, 18_000.0));
    }
}
