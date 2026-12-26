//! "Connect Razorpay" (payments-oauth.service.ts): `payments.razorpayOAuthStart` (the signed,
//! dated `state` and Razorpay's authorize URL), the `state` check of
//! `payments.razorpayOAuthComplete` (a valid state hands back: the code exchange and webhook
//! registration stay on TS), and `payments.fixWebhook`'s pasted-keys answer (a Connect account
//! hands back). Plus the not-installed / not-found answers of `emi.offerCodes` and
//! `emi.tryVariant`, whose real answers stay on TS.
use super::kit_writes_a::parse_in;
use super::pay_core::{self as pc, bad, hand_back};
use super::writes::record_change;
use super::{query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;

const STATE_TTL_MS: i64 = 30 * 60_000;
const AUTHORIZE_URL: &str = "https://auth.razorpay.com/authorize";

/// `razorpayOAuthApp(process.env)`: the client id when both values are set.
fn oauth_client_id() -> Option<String> {
    let v = |k: &str| std::env::var(k).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let id = v("RAZORPAY_OAUTH_CLIENT_ID")?;
    v("RAZORPAY_OAUTH_CLIENT_SECRET")?;
    Some(id)
}

fn not_set_up() -> Out {
    bad("Connect Razorpay is not set up here.")
}

fn secret(ctx: &Ctx<'_>) -> R<String> {
    ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))
}

/// `loadEnv(process.env).ADMIN_URL`.
fn admin_url() -> R<String> {
    match std::env::var("ADMIN_URL") {
        Err(_) => Ok("http://localhost:3200".into()),
        Ok(v) if url::Url::parse(&v).is_ok() && v.is_ascii() => Ok(v),
        Ok(_) => Err(hand_back("ADMIN_URL (TS validates)")),
    }
}

/// `razorpayRedirectUri(adminUrl)`.
fn redirect_uri(admin: &str) -> String {
    format!("{}/api/apps/razorpay/oauth/callback", admin.strip_suffix('/').unwrap_or(admin))
}

fn state_mac(payload: &str, secret: &str) -> R<String> {
    let mut mac = Hmac::<Sha256>::new_from_slice(format!("razorpay-oauth:{secret}").as_bytes()).map_err(|_| hand_back("hmac key"))?;
    mac.update(payload.as_bytes());
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

/// `signOAuthState({ storeId, mode }, secret)`.
fn sign_state(store: &str, mode: &str, secret: &str) -> R<String> {
    use ring::rand::SecureRandom;
    let mut n = [0u8; 8];
    ring::rand::SystemRandom::new().fill(&mut n).map_err(|_| hand_back("no randomness"))?;
    let nonce: String = n.iter().map(|b| format!("{b:02x}")).collect();
    let exp = chrono::Utc::now().timestamp_millis() + STATE_TTL_MS;
    let body = json!({ "storeId": store, "mode": mode, "exp": exp, "n": nonce }).to_string();
    let payload = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(body);
    Ok(format!("{payload}.{}", state_mac(&payload, secret)?))
}

/// `verifyOAuthState(raw, secret)`: (storeId, mode), or None when forged or expired.
fn verify_state(raw: &str, secret: &str) -> R<Option<(String, &'static str)>> {
    let mut parts = raw.split('.');
    let (Some(payload), Some(mac)) = (parts.next(), parts.next()) else { return Ok(None) };
    if payload.is_empty() || mac.is_empty() {
        return Ok(None);
    }
    let expected = state_mac(payload, secret)?;
    if expected.len() != mac.len() || !bool::from(subtle::ConstantTimeEq::ct_eq(expected.as_bytes(), mac.as_bytes())) {
        return Ok(None);
    }
    // Signed with our key: anything odd from here is TS's to judge (lenient base64url, JSON).
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload).map_err(|_| hand_back("state payload base64"))?;
    let s: Value = serde_json::from_slice(&bytes).map_err(|_| hand_back("state payload JSON"))?;
    let (Some(store), Some(exp)) = (s.get("storeId").and_then(Value::as_str), s.get("exp").and_then(Value::as_f64)) else { return Ok(None) };
    if exp < chrono::Utc::now().timestamp_millis() as f64 {
        return Ok(None);
    }
    Ok(Some((store.to_string(), if s.get("mode").and_then(Value::as_str) == Some("live") { "live" } else { "test" })))
}

/// `payments.razorpayOAuthStart`.
pub async fn oauth_start(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_oauth_start"), &i)?;
    let Some(client) = oauth_client_id() else { return Err(not_set_up()) };
    let mode = if input["mode"].as_str() == Some("live") { "live" } else { "test" };
    let state = sign_state(&ctx.scope.member.store_id.to_string(), mode, &secret(ctx)?)?;
    let q = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", &client)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", &redirect_uri(&admin_url()?))
        .append_pair("scope", "read_write")
        .append_pair("state", &state)
        .finish();
    let out = V::J(json!({ "url": format!("{AUTHORIZE_URL}?{q}") }));
    record_change(ctx, "payments.razorpayOAuthStart", &i, &out).await;
    Ok(out)
}

/// `payments.razorpayOAuthComplete`: refusals answered here; a good state hands back.
pub async fn oauth_complete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pay_oauth_complete"), &i)?;
    if oauth_client_id().is_none() {
        return Err(not_set_up());
    }
    let state = verify_state(input["state"].as_str().unwrap_or(""), &secret(ctx)?)?;
    match state {
        Some((store, _)) if store == ctx.scope.member.store_id.to_string() => Err(hand_back("razorpay OAuth code exchange + webhook (TS)")),
        _ => Err(bad("This link has expired. Try Connect again.")),
    }
}

/// `payments.fixWebhook`: only a Connect Razorpay account can be fixed; that fix stays on TS.
pub async fn fix_webhook(ctx: &Ctx<'_>, i: In) -> R<V> {
    let s = pc::load_settings(ctx).await?;
    let saved = pc::decrypted_providers(ctx, &s)?.get("razorpay").cloned().unwrap_or_else(|| json!({}));
    let has = |k: &str| saved.get(k).and_then(Value::as_str).is_some_and(|v| !v.is_empty());
    if has("accessToken") && has("accountId") {
        return Err(hand_back("razorpay webhook fix (outside call, TS)"));
    }
    let out = V::J(json!({ "ok": false, "message": "Only a \"Connect Razorpay\" account can be fixed from here." }));
    record_change(ctx, "payments.fixWebhook", &i, &out).await;
    Ok(out)
}

/// `requireInstalled` of the EMI router.
pub(super) async fn emi_installed(ctx: &Ctx<'_>) -> R<()> {
    if super::kit::installed(ctx).await?.iter().any(|a| a == "emi-pay-later") {
        return Ok(());
    }
    Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the EMI & offers app first")))
}

/// `emi.offerCodes`: the not-installed answer; the list (describeDiscountValue) stays on TS.
pub async fn emi_offer_codes(ctx: &Ctx<'_>, _i: In) -> R<V> {
    emi_installed(ctx).await?;
    Err(hand_back("emi.offerCodes list (describeDiscountValue not ported)"))
}

/// `emi.tryVariant`: not installed / gone answered here; the explanation stays on TS.
pub async fn emi_try_variant(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_emi_try_variant"), &i)?;
    emi_installed(ctx).await?;
    let id = uuid::Uuid::parse_str(input["variantId"].as_str().unwrap_or("")).map_err(|_| hand_back("variant id"))?;
    let found = query_opt_c(ctx, r#"select "variant"."id" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = $1"#, &[&id]).await?;
    if found.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Product not found")));
    }
    Err(hand_back("emi.tryVariant explanation (explainEmiFor not ported)"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn state_round_trip() {
        let s = super::sign_state("11111111-1111-4111-8111-111111111111", "live", "secret-secret-secret").ok().unwrap();
        let v = super::verify_state(&s, "secret-secret-secret").ok().unwrap();
        assert_eq!(v, Some(("11111111-1111-4111-8111-111111111111".to_string(), "live")));
        assert_eq!(super::verify_state(&s, "other-secret-secret").ok().unwrap(), None);
        assert_eq!(super::verify_state("x", "secret-secret-secret").ok().unwrap(), None);
    }
}
