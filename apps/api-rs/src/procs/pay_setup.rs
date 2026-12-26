//! Settings › Payments writes (packages/api/src/routers/payments.ts with
//! payments-setup.service.ts, payments-manual.service.ts, payments-adjustment.service.ts):
//! the method row, routing, rules, capture, manual rows, bank transfer abroad, the extra
//! charge, skip setup, Active/Inactive, Live ⇄ Test, Test connection and Connect, plus the
//! refused-keys banner (`gatewayAlerts`). Everything that saves the blob goes through
//! `pay_core::write_settings` (masked secrets = unchanged, every enabled provider validated,
//! secrets encrypted); gateway checks through `pay_test`.
use super::kit_writes_a::parse_in;
use super::pay_core::{self as pc, bad, hand_back};
use super::writes::record_change;
use super::{query_c, In, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};

const MASK: &str = "••••";

fn ok_true() -> V {
    V::J(json!({ "ok": true }))
}

fn install_first() -> crate::rpc::Out {
    bad("Install this app from Apps first.")
}

/// `payments.gatewayAlerts`.
pub async fn gateway_alerts(ctx: &Ctx<'_>, i: In) -> R<V> {
    let rows = query_c(
        ctx,
        r#"select "gateway", "unhealthy_since", "last_error" from "payment_gateway_health" where ("payment_gateway_health"."store_id" = $1 and "payment_gateway_health"."unhealthy_since" is not null)"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let mut out = Vec::new();
    for r in rows {
        let gateway: String = r.get(0);
        let Some(since) = r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(1) else { continue };
        let last: Option<String> = r.get(2);
        let id = if gateway.starts_with("razorpay") { "razorpay".to_string() } else { gateway.clone() };
        if !id.is_ascii() {
            return Err(hand_back("gateway name not ASCII (toUpperCase)"));
        }
        let name = match id.chars().next() {
            Some(c) => format!("{}{}", c.to_ascii_uppercase(), &id[1..]),
            None => String::new(),
        };
        out.push(json!({ "gateway": gateway, "name": name, "since": pc::js_iso(since), "lastError": last }));
    }
    let out = V::J(Value::Array(out));
    record_change(ctx, "payments.gatewayAlerts", &i, &out).await;
    Ok(out)
}

/// `payments.saveMethods` (`savePaymentMethods`).
pub async fn save_methods(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_save_methods"), &i)?;
    let reg = pc::registry(ctx).await?;
    pc::write_settings(ctx, &reg, |mut s| {
        let usable = |id: &str| pc::in_registry(&reg, id) && !pc::is_inactive(&s, id);
        let providers = pc::providers_of(&s);
        let filled = |id: &str, k: &str| providers.get(id).and_then(|c| c.get(k)).and_then(Value::as_str).is_some_and(|v| !v.is_empty());
        let enabled = pc::enabled_of(&s);
        let gateway = enabled
            .iter()
            .find(|e| pc::is_gateway(e))
            .cloned()
            .or_else(|| pc::GATEWAYS.iter().find(|id| usable(id) && filled(id, "keyId")).map(|x| x.to_string()))
            .or_else(|| pc::GATEWAYS.iter().find(|id| usable(id) && filled(id, "appId")).map(|x| x.to_string()));
        let mut with = s.clone();
        with["methods"] = input["methods"].clone();
        let full = pc::checkout_methods(&with);
        let next_enabled = match s.get("routing").filter(|r| r.is_object()) {
            Some(r) => {
                let gateways: Vec<String> = pc::strings(r.get("order")).into_iter().filter(|g| usable(g)).collect();
                pc::enabled_for_gateways(&enabled, &full, &gateways)
            }
            None => pc::enabled_for_methods(&enabled, &full, gateway.as_deref()),
        };
        s["methods"] = pc::methods_value(&full);
        s["enabled"] = json!(next_enabled);
        Ok(s)
    })
    .await?;
    let out = ok_true();
    record_change(ctx, "payments.saveMethods", &i, &out).await;
    Ok(out)
}

/// `payments.saveRouting` (`savePaymentRouting` with `cleanRouting`).
pub async fn save_routing(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_save_routing"), &i)?;
    let reg = pc::registry(ctx).await?;
    pc::write_settings(ctx, &reg, |mut s| {
        let providers = pc::providers_of(&s);
        let usable = |id: &str| pc::in_registry(&reg, id) && pc::key_sets(&providers, id).active.is_some();
        let mut order: Vec<String> = Vec::new();
        for id in pc::strings(input.get("order")) {
            if !order.contains(&id) {
                order.push(id);
            }
        }
        let order: Vec<String> = order.into_iter().filter(|id| pc::is_gateway(id) && usable(id)).collect();
        let mut methods = Map::new();
        for m in pc::ONLINE {
            if let Some(id) = input.get("methods").and_then(|x| x.get(m)).and_then(Value::as_str) {
                if !id.is_empty() && order.iter().any(|o| o == id) {
                    methods.insert(m.to_string(), json!(id));
                }
            }
        }
        let mut inactive = s.get("inactive").and_then(Value::as_object).cloned().unwrap_or_default();
        let mut enabled = pc::enabled_of(&s);
        for id in pc::GATEWAYS {
            if !usable(id) {
                continue;
            }
            let fam = pc::family(&reg, id);
            if order.iter().any(|o| o == id) {
                let restore = inactive.get(id).map(|v| pc::strings(Some(v))).unwrap_or_default();
                inactive.shift_remove(id);
                let add: Vec<String> = restore.into_iter().filter(|x| !pc::is_gateway(x) && !enabled.contains(x)).collect();
                enabled.extend(add);
            } else if enabled.iter().any(|e| e == id) || !inactive.contains_key(id) {
                let was_on: Vec<String> = enabled.iter().filter(|x| fam.contains(x)).cloned().collect();
                inactive.insert(id.to_string(), json!(if was_on.is_empty() { vec![id.to_string()] } else { was_on }));
                enabled.retain(|x| !fam.contains(x));
            }
        }
        let methods_row = pc::checkout_methods(&s);
        s["enabled"] = json!(pc::enabled_for_gateways(&enabled, &methods_row, &order));
        s["routing"] = json!({ "order": order, "methods": methods });
        s["inactive"] = Value::Object(inactive);
        Ok(s)
    })
    .await?;
    let out = ok_true();
    record_change(ctx, "payments.saveRouting", &i, &out).await;
    Ok(out)
}

/// `payments.saveMethodRules`.
pub async fn save_method_rules(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_save_method_rules"), &i)?;
    let reg = pc::registry(ctx).await?;
    pc::write_settings(ctx, &reg, |mut s| {
        s["methodRules"] = input["rules"].clone();
        Ok(s)
    })
    .await?;
    let out = ok_true();
    record_change(ctx, "payments.saveMethodRules", &i, &out).await;
    Ok(out)
}

/// `payments.saveCapture` (manual only where the gateway can: Razorpay).
pub async fn save_capture(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_save_capture"), &i)?;
    let gateway = input["gatewayId"].as_str().unwrap_or("").to_string();
    let manual = input["mode"].as_str() == Some("manual");
    let reg = pc::registry(ctx).await?;
    pc::write_settings(ctx, &reg, |mut s| {
        let mut capture = s.get("capture").and_then(Value::as_object).cloned().unwrap_or_default();
        if manual && gateway == "razorpay" {
            capture.insert(gateway.clone(), json!("manual"));
        } else {
            capture.shift_remove(&gateway);
        }
        s["capture"] = Value::Object(capture);
        Ok(s)
    })
    .await?;
    let out = ok_true();
    record_change(ctx, "payments.saveCapture", &i, &out).await;
    Ok(out)
}

/// `enabled` with `manual` on while a row is live (both manual saves).
fn manual_enabled(s: &Value, live: bool) -> Vec<String> {
    let enabled = pc::enabled_of(s);
    let was_on = enabled.iter().any(|e| e == "manual");
    if live {
        if was_on {
            enabled
        } else {
            enabled.into_iter().chain(["manual".to_string()]).collect()
        }
    } else {
        enabled.into_iter().filter(|e| e != "manual").collect()
    }
}

/// `payments.saveManual` (`saveManualPaymentMethod`).
pub async fn save_manual(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_save_manual"), &i)?;
    let kind = input["kind"].as_str().unwrap_or("upi").to_string();
    let on = input["on"].as_bool() == Some(true);
    let note = super::input::js_trim(input["note"].as_str().unwrap_or("")).to_string();
    let adjustment = input.get("adjustment").cloned();
    let reg = pc::registry(ctx).await?;
    pc::write_settings(ctx, &reg, |mut s| {
        let mut manual = s.pointer("/providers/manual").and_then(Value::as_object).cloned().unwrap_or_default();
        let keys: &[&str] = if kind == "upi" { &["upiId", "payeeName"] } else { &["bankName", "accountName", "accountNumber", "ifsc"] };
        for k in keys {
            let Some(v) = input.get("fields").and_then(|f| f.get(*k)).and_then(Value::as_str) else { continue };
            let t = super::input::js_trim(v);
            if t.is_empty() {
                manual.shift_remove(*k);
            } else if *k == "ifsc" {
                if !t.is_ascii() {
                    return Err(hand_back("IFSC not ASCII (toUpperCase)"));
                }
                manual.insert(k.to_string(), json!(t.to_ascii_uppercase()));
            } else {
                manual.insert(k.to_string(), json!(t));
            }
        }
        let manual_v = Value::Object(manual.clone());
        if on && !pc::manual_row_ready(&kind, &manual_v) {
            return Err(bad(if kind == "upi" { "Enter your UPI ID and payee name first." } else { "Enter the bank, account holder, account number and IFSC first." }));
        }
        let was_on = pc::enabled_of(&s).iter().any(|e| e == "manual");
        let rows = s.get("manualRows").filter(|r| r.is_object()).cloned();
        let row = |id: &str| rows.as_ref().and_then(|r| r.get(id)).filter(|x| !x.is_null()).cloned().unwrap_or_else(|| json!({ "on": was_on && pc::manual_row_on(rows.as_ref(), id) }));
        let mut upi = row("upi");
        let mut bank = row("bank");
        let mine = if note.is_empty() { json!({ "on": on }) } else { json!({ "on": on, "note": note }) };
        if kind == "upi" {
            upi = mine;
        } else {
            bank = mine;
        }
        let manual_rows = json!({ "upi": upi, "bank": bank });
        let live = pc::any_manual_row_live(&manual_v, Some(&manual_rows), s.get("intlBank"));
        let enabled = manual_enabled(&s, live);
        let mut adjustments = s.get("adjustments").and_then(Value::as_object).cloned().unwrap_or_default();
        match &adjustment {
            Some(Value::Null) => {
                adjustments.shift_remove("manual");
            }
            Some(a) => {
                adjustments.insert("manual".into(), a.clone());
            }
            None => {}
        }
        if !s["providers"].is_object() {
            s["providers"] = json!({});
        }
        s["providers"]["manual"] = manual_v;
        s["manualRows"] = manual_rows;
        s["enabled"] = json!(enabled);
        s["adjustments"] = Value::Object(adjustments);
        Ok(s)
    })
    .await?;
    let out = ok_true();
    record_change(ctx, "payments.saveManual", &i, &out).await;
    Ok(out)
}

/// `payments.saveIntlBank` (`saveIntlBank`); one account per currency is the schema's refine.
pub async fn save_intl_bank(ctx: &Ctx<'_>, i: In) -> R<V> {
    let intl = parse_in(zprog!("in_pay_save_intl_bank"), &i)?;
    let accounts = intl["accounts"].as_array().cloned().unwrap_or_default();
    let mut seen: Vec<&str> = Vec::new();
    for a in &accounts {
        let c = a["currency"].as_str().unwrap_or("");
        if seen.contains(&c) {
            return Err(hand_back("input: one account per currency (TS answers)"));
        }
        seen.push(c);
    }
    if intl["on"].as_bool() == Some(true) && accounts.is_empty() {
        return Err(bad("Add an account first."));
    }
    let reg = pc::registry(ctx).await?;
    pc::write_settings(ctx, &reg, |mut s| {
        let manual = s.pointer("/providers/manual").cloned().unwrap_or_else(|| json!({}));
        let was_on = pc::enabled_of(&s).iter().any(|e| e == "manual");
        let rows = match s.get("manualRows").filter(|r| r.is_object()) {
            Some(r) => r.clone(),
            None => json!({ "upi": { "on": was_on }, "bank": { "on": was_on } }),
        };
        let live = pc::any_manual_row_live(&manual, Some(&rows), Some(&intl));
        let enabled = manual_enabled(&s, live);
        s["intlBank"] = intl.clone();
        s["manualRows"] = rows;
        s["enabled"] = json!(enabled);
        Ok(s)
    })
    .await?;
    let out = ok_true();
    record_change(ctx, "payments.saveIntlBank", &i, &out).await;
    Ok(out)
}

/// `payments.saveAdjustment` (`savePaymentAdjustment`).
pub async fn save_adjustment(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_save_adjustment"), &i)?;
    let id = input["providerId"].as_str().unwrap_or("").to_string();
    let adjustment = input.get("adjustment").cloned().unwrap_or(Value::Null);
    let reg = pc::registry(ctx).await?;
    let saved = pc::write_settings(ctx, &reg, |mut s| {
        let mut adj = s.get("adjustments").and_then(Value::as_object).cloned().unwrap_or_default();
        adj.shift_remove(&id);
        if !adjustment.is_null() {
            adj.insert(id.clone(), adjustment.clone());
        }
        s["adjustments"] = Value::Object(adj);
        Ok(s)
    })
    .await?;
    let out = V::J(json!({ "adjustment": saved.get("adjustments").and_then(|a| a.get(&id)).cloned().unwrap_or(Value::Null) }));
    record_change(ctx, "payments.saveAdjustment", &i, &out).await;
    Ok(out)
}

/// `payments.skipSetup`.
pub async fn skip_setup(ctx: &Ctx<'_>, i: In) -> R<V> {
    let reg = pc::registry(ctx).await?;
    let now = pc::js_iso(chrono::Utc::now());
    pc::write_settings(ctx, &reg, |mut s| {
        s["setupSkippedAt"] = json!(now);
        Ok(s)
    })
    .await?;
    let out = ok_true();
    record_change(ctx, "payments.skipSetup", &i, &out).await;
    Ok(out)
}

/// `payments.setActive` (`setPaymentGatewayActive`): on the stored blob, no re-encryption.
pub async fn set_active(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_set_active"), &i)?;
    let id = input["providerId"].as_str().unwrap_or("").to_string();
    let reg = pc::registry(ctx).await?;
    let mut s = pc::load_settings(ctx).await?;
    let out = if input["active"].as_bool() == Some(true) {
        if pc::key_sets(&pc::providers_of(&s), &id).active.is_none() {
            V::J(json!({ "ok": false, "message": "Connect it first." }))
        } else {
            let methods = pc::checkout_methods(&s);
            pc::activate(&mut s, &id, &methods);
            pc::update_payments(ctx, &s).await?;
            ok_true()
        }
    } else {
        pc::deactivate(&mut s, &id, &pc::family(&reg, &id));
        pc::update_payments(ctx, &s).await?;
        ok_true()
    };
    record_change(ctx, "payments.setActive", &i, &out).await;
    Ok(out)
}

fn fields_of(input: &Value) -> Map<String, Value> {
    input.get("fields").and_then(Value::as_object).cloned().unwrap_or_default()
}

/// What `testPaymentConnection` gives before any request: its answer, or the check to send.
pub(super) enum TestPlan {
    Answer(Value),
    Send(super::pay_test::Probe),
}

/// `testPaymentConnection(tx, storeId, registry, env, providerId, fields, mode)` up to the
/// request: every hand-back happens here, before the rate limit counts the try.
pub(super) async fn plan_test(ctx: &Ctx<'_>, reg: &[&Value], id: &str, fields: &Map<String, Value>, mode: Option<&str>) -> R<TestPlan> {
    if !pc::in_registry(reg, id) {
        return Ok(TestPlan::Answer(json!({ "ok": false, "message": "Install this app from Apps first." })));
    }
    let s = pc::load_settings(ctx).await?;
    let sets = pc::key_sets(&pc::decrypted_providers(ctx, &s)?, id);
    let slot = mode.or(sets.active).unwrap_or("live");
    let stored = sets.get(slot).and_then(Value::as_object).cloned().unwrap_or_default();
    let mut merged = stored.clone();
    for (k, v) in fields {
        let masked = v.as_str().is_some_and(|t| t.starts_with(MASK));
        merged.insert(k.clone(), if masked { stored.get(k).cloned().unwrap_or(json!("")) } else { v.clone() });
    }
    if let Some(m) = mode {
        if pc::MODE_FIELD.contains(&id) {
            merged.insert("mode".into(), json!(m));
        }
    }
    let secret_set = merged.get("webhookSecret").and_then(Value::as_str).is_some_and(|v| !v.is_empty());
    if !secret_set {
        if merged.get("webhookSecret").is_some_and(|v| !v.is_null() && !v.is_string()) {
            return Err(hand_back("webhookSecret not text"));
        }
        merged.insert("webhookSecret".into(), json!("not-needed-for-a-test"));
    }
    let errors = pc::payment_errors(id, &merged)?;
    if !errors.is_empty() {
        return Ok(TestPlan::Answer(json!({ "ok": false, "message": format!("Fill in: {}", errors.join(", ")) })));
    }
    Ok(TestPlan::Send(super::pay_test::prepare(id, &merged)?))
}

/// The plan's answer: the gateway's, when it has to be asked. Never hands back.
pub(super) async fn finish_test(p: TestPlan) -> Value {
    match p {
        TestPlan::Answer(v) => v,
        TestPlan::Send(probe) => super::pay_test::probe(&probe).await,
    }
}

/// `payments.testConnection` (a read: no activity row).
pub async fn test_connection(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_test_connection"), &i)?;
    let reg = pc::registry(ctx).await?;
    let id = input["providerId"].as_str().unwrap_or("").to_string();
    let plan = plan_test(ctx, &reg, &id, &fields_of(&input), input.get("mode").and_then(Value::as_str)).await?;
    pc::test_connection_limit(ctx).await?;
    Ok(V::J(finish_test(plan).await))
}

/// The change `connectPaymentGateway` makes to the masked settings: one key set saved; in use,
/// the gateway becomes the main way to pay. `worker`: the public worker URL (Cashfree only).
pub(super) fn connect_change(s: Value, id: &str, fields: &Map<String, Value>, mode: Option<&str>, ever_saved: bool, store: &str, worker: Option<&str>) -> R<Value> {
    let enabled = pc::enabled_of(&s);
    let methods = if s.get("methods").and_then(Value::as_array).is_some_and(|a| !a.is_empty()) {
        pc::checkout_methods(&s)
    } else {
        let cod = ever_saved && enabled.iter().any(|e| e == "cod");
        let mut d = s.clone();
        d["methods"] = json!([
            { "id": "upi", "on": true }, { "id": "card", "on": true }, { "id": "netbanking", "on": true },
            { "id": "wallet", "on": false }, { "id": "emi", "on": false }, { "id": "cod", "on": cod }
        ]);
        pc::checkout_methods(&d)
    };
    let providers = pc::providers_of(&s);
    let fields_v = Value::Object(fields.clone());
    let slot = mode.or_else(|| pc::key_set_mode(Some(&fields_v))).unwrap_or("live");
    let mut saved = pc::key_sets(&providers, id).get(slot).and_then(Value::as_object).cloned().unwrap_or_default();
    for (k, v) in fields {
        saved.insert(k.clone(), v.clone());
    }
    if pc::MODE_FIELD.contains(&id) {
        saved.insert("mode".into(), json!(slot));
    }
    let saved_v = Value::Object(saved.clone());
    if let Some(detected) = pc::key_set_mode(Some(&saved_v)) {
        if detected != slot {
            return Err(bad(if slot == "live" { "These are test keys. Paste your live keys here." } else { "These are live keys. Paste your test keys here." }));
        }
    }
    if id == "cashfree" {
        let worker = worker.ok_or_else(|| hand_back("cashfree notifyUrl without a worker URL"))?;
        saved.insert("notifyUrl".into(), json!(pc::webhook_url(worker, id, store)));
    }
    let (next, in_use) = pc::with_key_set(&providers, id, slot, Value::Object(saved));
    let mut s = s;
    s["providers"] = Value::Object(next);
    if !in_use {
        return Ok(s);
    }
    s["methods"] = pc::methods_value(&methods);
    pc::activate(&mut s, id, &methods);
    Ok(s)
}

/// `paymentsEverSaved`: the stored blob has its own `enabled` list.
pub(super) async fn ever_saved(ctx: &Ctx<'_>) -> R<bool> {
    let raw = pc::raw_payments(ctx).await?;
    Ok(raw.as_ref().and_then(|r| r.get("enabled")).is_some_and(Value::is_array))
}

/// `connectPaymentGateway` without the write: the blob it would save.
pub(super) async fn plan_connect(ctx: &Ctx<'_>, reg: &[&Value], id: &str, fields: &Map<String, Value>, mode: Option<&str>) -> R<Value> {
    let saved_before = ever_saved(ctx).await?;
    let store = ctx.scope.member.store_id.to_string();
    let worker = if id == "cashfree" { Some(pc::worker_url()?) } else { None };
    pc::plan_settings(ctx, reg, |s| connect_change(s, id, fields, mode, saved_before, &store, worker.as_deref())).await
}

/// `payments.connect`: the read-only key check (rate limited), then the save. The save is built
/// before the check, so nothing after the gateway's answer can hand back; its refusal (test keys
/// under Live) still comes after a failed check, as in TS.
pub async fn connect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_connect"), &i)?;
    let id = input["providerId"].as_str().unwrap_or("").to_string();
    let mode = input.get("mode").and_then(Value::as_str).map(String::from);
    let fields = fields_of(&input);
    let reg = pc::registry(ctx).await?;
    if !pc::in_registry(&reg, &id) {
        return Err(install_first());
    }
    let plan = plan_test(ctx, &reg, &id, &fields, mode.as_deref()).await?;
    let blob = match plan_connect(ctx, &reg, &id, &fields, mode.as_deref()).await {
        Err(crate::rpc::Out::Fallback(why)) => return Err(crate::rpc::Out::Fallback(why)),
        other => other,
    };
    pc::test_connection_limit(ctx).await?;
    let check = finish_test(plan).await;
    if check["ok"] != Value::Bool(true) {
        return Err(bad(check["message"].as_str().unwrap_or("").to_string()));
    }
    pc::update_payments(ctx, &blob?).await?;
    pc::mark_healthy(ctx, &id).await?;
    let out = ok_true();
    record_change(ctx, "payments.connect", &i, &out).await;
    Ok(out)
}

/// `payments.switchMode` (`switchPaymentMode`): going live runs the gateway's own check first.
/// Everything that could hand back is worked out before the rate limit and the check.
pub async fn switch_mode(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_switch_mode"), &i)?;
    let id = input["providerId"].as_str().unwrap_or("").to_string();
    let to = if input["mode"].as_str() == Some("live") { "live" } else { "test" };
    let reg = pc::registry(ctx).await?;
    let no_keys = || json!({ "ok": false, "code": "no_keys", "message": format!("Add your {to} keys first.") });
    let current = pc::load_settings(ctx).await?;
    let decrypted = pc::decrypted_providers(ctx, &current)?;
    let swapped = pc::switch_key_set(&pc::providers_of(&current), &id, to);
    // Before the request: the answer without one, or the check to send.
    let plan: Result<Option<super::pay_test::Probe>, Value> = match pc::key_sets(&decrypted, &id).get(to).and_then(Value::as_object).cloned() {
        None => Err(no_keys()),
        Some(_) if to != "live" => Ok(None),
        Some(incoming) => {
            let mut cfg = decrypted.get(&id).and_then(Value::as_object).cloned().unwrap_or_default();
            cfg.extend(incoming);
            let errors = pc::payment_errors(&id, &cfg)?;
            if !errors.is_empty() {
                Err(json!({ "ok": false, "code": "check_failed", "message": format!("Fill in: {}", errors.join(", ")) }))
            } else if id == "decentro" {
                return Err(hand_back("decentro testConnection is not ported"));
            } else {
                Ok(Some(super::pay_test::prepare(&id, &cfg)?))
            }
        }
    };
    pc::test_connection_limit(ctx).await?;
    if !pc::in_registry(&reg, &id) {
        return Err(install_first());
    }
    let result = 'r: {
        let probe = match plan {
            Err(answer) => break 'r answer,
            Ok(p) => p,
        };
        if let Some(p) = probe {
            let check = super::pay_test::probe(&p).await;
            if check["ok"] != Value::Bool(true) {
                break 'r json!({ "ok": check["ok"], "message": check["message"], "code": "check_failed" });
            }
        }
        match swapped {
            None => no_keys(),
            Some(p) => {
                let mut next = current.clone();
                next["providers"] = Value::Object(p);
                pc::update_payments(ctx, &next).await?;
                json!({ "ok": true, "message": if to == "live" { "Live: payments are real." } else { "Test mode is on." } })
            }
        }
    };
    if result["ok"] == Value::Bool(true) {
        pc::mark_healthy(ctx, &id).await?;
    }
    let out = V::J(result);
    record_change(ctx, "payments.switchMode", &i, &out).await;
    Ok(out)
}
