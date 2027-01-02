//! The thank-you page's reads (`ThankYouPage`'s `inStore` block), as one JSON input in the shape
//! of a parity case, plus the checks only the database or the request can answer. Read-only: the
//! page's `after()` Search & discovery write and its token minting stay Next's (a shopper they
//! would apply to is handed back).
//!
//! Hands back (`x-plain-skip-reason`):
//! - `thank-you:not-found`: no order with that number, or neither the signed-in owner nor a valid
//!   order-view token (Next answers its 404, or takes a token Rust is stricter about).
//! - `thank-you:query`: `?again=` or `?back=` (a repeat checkout's notice, the return from a
//!   gateway unpaid: states with their own markup or a redirect), or `?wait=` twice. `?wait=1`
//!   ("paid at the gateway") is drawn: it only turns a gateway attempt into "Confirming".
//! - `thank-you:ab`: the browser is in the store's tests (`wc_ab=1` with a valid `wc_vid`): Next
//!   may count the purchase for GrowthBook or an A/B rollout (`ExperimentBeacon`).
//!
//! Search & discovery's "order" step (`recordDiscoveryOrder` in `after()`) is done here too:
//! `Loaded::discovery` names the visitor, and the caller writes once the page has gone out.
//! - `thank-you:self-service`: an open order in a store with Cancel or Change address on
//!   (`OrderHelpPanel`, server actions).
//! - `thank-you:post-purchase`: the Cart drawer app's post-purchase offer may show (or its preview).
//! - `thank-you:order-links`: the Affiliates app is installed with its "Share and earn" invite on
//!   (its enrol offer and token are not ported), or the GST invoices app's settings say `storefrontLink: false`
//!   (Next shows no link only when the whole settings document is valid; Rust does not check it).
//!
//! The GST invoices app's "Download invoice" / "Download credit note" links are signed here
//! (`documentLinkPath`: 30 days, the same HMAC) and drawn under the order details.
//! - `thank-you:logo`: a theme logo `ThemeSchema` would refuse.
//! - `thank-you:branding` / `thank-you:theme-colour`: a stored branding Rust is unsure of.
//! - `thank-you:staff-check`: the staff email check (`noSaleReason`) could not be read.
//! - everything `super::hand_back` names.

use super::super::account::frame;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{json, Value as Json};
use uuid::Uuid;

/// What the request brings besides the path.
pub struct Request<'a> {
    pub query: &'a str,
    /// The `wc_ov` cookie (the order page's token, `ORDER_VIEW_COOKIE`).
    pub order_cookie: Option<&'a str>,
    /// `discoveryVisitor`: a valid `wc_vid` with a yes to analytics.
    pub visitor: Option<String>,
    /// `testVisitorId(wc_vid, wc_ab) !== null`: the browser carries the test marker.
    pub ab: bool,
    /// The Cart drawer app's preview cookie (`wc_cart_preview`) is set.
    pub cart_preview: bool,
    /// The `wc_customer` session's shopper.
    pub shopper: Option<Uuid>,
}

/// What the store row gives.
pub struct Store<'a> {
    pub name: &'a str,
    pub phone: Option<&'a str>,
    pub preferences: &'a Json,
    pub theme: &'a Json,
    pub installed: &'a [String],
    /// The live imported theme's own header logo and dark logo (`withThemeLogo`:
    /// `liveLiquidLogoUrl`, `liveLiquidDarkLogoUrl`), used when neither Settings › Checkout ›
    /// Branding nor the theme's brand has a logo.
    pub theme_logos: &'a (Option<String>, Option<String>),
}

/// The page's input, its frame style, and whether it is a new sale for the pixels.
pub struct Loaded {
    pub input: Json,
    pub style: String,
    pub sale: bool,
    /// The visitor whose Search & discovery funnel this order may end (not for a test order).
    pub discovery: Option<String>,
}

/// The page's query: `orderPageToken` (`?t=` when still there, else the cookie), whether a state
/// with its own markup or redirect is asked for (`?again=`, `?back=`, or a repeated `?wait=`), and
/// `paidAtGateway` (`?wait=1`).
fn page_token<'a>(query: &'a str, cookie: Option<&'a str>) -> (Option<String>, bool, bool) {
    let mut t = None;
    let mut special = false;
    let mut waits: Vec<String> = vec![];
    for (k, v) in form_urlencoded::parse(query.trim_start_matches('?').as_bytes()) {
        match k.as_ref() {
            "t" if t.is_none() => t = Some(v.into_owned()),
            "again" | "back" => special = true,
            "wait" => waits.push(v.into_owned()),
            _ => {}
        }
    }
    // Next's `searchParams.wait` is an array when repeated: never '1'. Rust stays out of it.
    if waits.len() > 1 {
        special = true;
    }
    let at_gateway = waits.first().is_some_and(|w| w == "1");
    (t.filter(|v| !v.is_empty()).or_else(|| cookie.filter(|c| !c.is_empty()).map(str::to_string)), special, at_gateway)
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
}

/// Whether this viewer may see the order (`ownedBySession || validForThisOrder`).
pub fn may_view(order_id: &str, customer_id: Option<Uuid>, shopper: Option<Uuid>, token: Option<&str>, secret: &str, now: f64) -> (bool, bool) {
    let owned = shopper.is_some() && customer_id == shopper;
    let valid = !secret.is_empty() && token.and_then(|t| super::super::token_pages::verify_order_token("order-view", t, secret, now)).is_some_and(|id| id == order_id);
    (owned, owned || valid)
}

pub async fn load(tx: &Tx<'_>, secret: &str, number: i64, req: &Request<'_>, store: &Store<'_>) -> Result<Result<Loaded, &'static str>, AnyErr> {
    let (token, special, at_gateway) = page_token(req.query, req.order_cookie);
    if special {
        return Ok(Err("thank-you:query"));
    }
    let rows = tx
        .query(
            "select id, number::int8, status, draft_source, draft_expired_at is not null, payment_method, payment_status, fulfillment_status, \
             checkout_paid_at is not null, delivered_at is not null, email, phone, subtotal_paise::int8, discount_paise::int8, discount_code, \
             discount_label, shipping_paise::int8, shipping_rate_name, payment_adjustment_paise::int8, payment_adjustment_label, tax_paise::int8, \
             total_paise::int8, is_test, customer_id, shipping_address_id, cart_id is not null, pay_online_requested_at is not null, \
             balance_due_paise::int8, balance_paid_at is not null, draft_number::int8 \
             from \"order\" where store_id = $1 and number = $2",
            &[&tx.store, &(number as i32)],
        )
        .await?;
    let Some(r) = rows.first() else { return Ok(Err("thank-you:not-found")) };
    let id: Uuid = r.get(0);
    let customer: Option<Uuid> = r.get(23);
    let (owned, allowed) = may_view(&id.to_string(), customer, req.shopper, token.as_deref(), secret, now_ms());
    if !allowed {
        return Ok(Err("thank-you:not-found"));
    }
    let flag = |i: usize| if r.get::<_, bool>(i) { Json::Bool(true) } else { Json::Null };
    let status: String = r.get(2);
    let order = json!({
        "id": id.to_string(),
        "number": r.get::<_, i64>(1),
        "draftNumber": r.get::<_, Option<i64>>(29),
        "status": status,
        "draftSource": r.get::<_, Option<String>>(3),
        "draftExpiredAt": flag(4),
        "paymentMethod": r.get::<_, Option<String>>(5),
        "paymentStatus": r.get::<_, String>(6),
        "fulfillmentStatus": r.get::<_, String>(7),
        "checkoutPaidAt": flag(8),
        "deliveredAt": flag(9),
        "email": r.get::<_, Option<String>>(10),
        "phone": r.get::<_, Option<String>>(11),
        "subtotalPaise": r.get::<_, i64>(12),
        "discountPaise": r.get::<_, i64>(13),
        "discountCode": r.get::<_, Option<String>>(14),
        "discountLabel": r.get::<_, Option<String>>(15),
        "shippingPaise": r.get::<_, i64>(16),
        "shippingRateName": r.get::<_, Option<String>>(17),
        "paymentAdjustmentPaise": r.get::<_, i64>(18),
        "paymentAdjustmentLabel": r.get::<_, Option<String>>(19),
        "taxPaise": r.get::<_, i64>(20),
        "totalPaise": r.get::<_, i64>(21),
        "isTest": r.get::<_, bool>(22),
        "cartId": if r.get::<_, bool>(25) { Json::Bool(true) } else { Json::Null },
        "payOnlineRequestedAt": flag(26),
        "balanceDuePaise": r.get::<_, Option<i64>>(27),
        "balancePaidAt": flag(28),
    });
    let ship_id: Option<Uuid> = r.get(24);

    let lines: Vec<Json> = tx
        .query(
            "select id, title, variant_title, variant_id, quantity::int8, unit_price_paise::int8, preorder, preorder_note, gift_card \
             from order_line where order_id = $1",
            &[&id],
        )
        .await?
        .iter()
        .map(|l| {
            json!({
                "id": l.get::<_, Uuid>(0).to_string(),
                "title": l.get::<_, Option<String>>(1),
                "variantTitle": l.get::<_, Option<String>>(2),
                "variantId": l.get::<_, Option<Uuid>>(3).map(|v| v.to_string()),
                "quantity": l.get::<_, i64>(4),
                "unitPricePaise": l.get::<_, i64>(5),
                "preorder": l.get::<_, bool>(6),
                "preorderNote": l.get::<_, Option<String>>(7),
                "giftCard": l.get::<_, bool>(8),
            })
        })
        .collect();
    let payments: Vec<Json> = tx
        .query(
            "select id, provider, status, purpose, attempt::int8, amount_paise::int8, checkout_session, error, provider_payment_id \
             from payment where order_id = $1",
            &[&id],
        )
        .await?
        .iter()
        .map(|p| {
            json!({
                "id": p.get::<_, Uuid>(0).to_string(),
                "provider": p.get::<_, String>(1),
                "status": p.get::<_, String>(2),
                "purpose": p.get::<_, String>(3),
                "attempt": p.get::<_, i64>(4),
                "amountPaise": p.get::<_, i64>(5),
                "checkoutSession": p.get::<_, Option<Json>>(6),
                "error": p.get::<_, Option<String>>(7),
                "providerPaymentId": p.get::<_, Option<String>>(8),
            })
        })
        .collect();
    let card_ids: Vec<Uuid> = payments
        .iter()
        .filter(|p| p["provider"] == "gift_card")
        .filter_map(|p| p["providerPaymentId"].as_str().and_then(|v| Uuid::parse_str(v).ok()))
        .collect();
    let cards: Vec<Json> = if card_ids.is_empty() {
        vec![]
    } else {
        tx.query("select id, last_characters from gift_card where id = any($1)", &[&card_ids])
            .await?
            .iter()
            .map(|c| json!({ "id": c.get::<_, Uuid>(0).to_string(), "last": c.get::<_, String>(1) }))
            .collect()
    };
    // Each variant's own picture, else its product's first (`variantImageUrls`).
    let variant_ids: Vec<Uuid> = lines.iter().filter_map(|l| l["variantId"].as_str().and_then(|v| Uuid::parse_str(v).ok())).collect();
    let mut images = serde_json::Map::new();
    if !variant_ids.is_empty() {
        for v in tx
            .query(
                "select v.id, coalesce(m.url, (select m2.url from product_media pm join media m2 on m2.id = pm.media_id where pm.product_id = v.product_id order by pm.position limit 1)) \
                 from variant v left join media m on m.id = v.media_id where v.id = any($1)",
                &[&variant_ids],
            )
            .await?
        {
            if let Some(url) = v.get::<_, Option<String>>(1) {
                images.insert(v.get::<_, Uuid>(0).to_string(), Json::String(url));
            }
        }
    }
    let ship_to = match ship_id {
        Some(a) => tx
            .query("select name, line1, line2, city, state_code, pincode, country, phone from address where id = $1", &[&a])
            .await?
            .first()
            .map(|a| {
                json!({
                    "name": a.get::<_, Option<String>>(0), "line1": a.get::<_, Option<String>>(1), "line2": a.get::<_, Option<String>>(2),
                    "city": a.get::<_, Option<String>>(3), "stateCode": a.get::<_, Option<String>>(4), "pincode": a.get::<_, Option<String>>(5),
                    "country": a.get::<_, Option<String>>(6), "phone": a.get::<_, Option<String>>(7),
                })
            })
            .unwrap_or(Json::Null),
        None => Json::Null,
    };
    // The latest courier shipment: its status moves the bar, its link is "Track order".
    let shipment = tx
        .query(
            "select status, coalesce(tracking_url, tracking ->> 'trackingUrl') from shipment where order_id = $1 order by created_at desc limit 1",
            &[&id],
        )
        .await?
        .first()
        .map(|s| json!({ "status": s.get::<_, String>(0), "trackingUrl": s.get::<_, Option<String>>(1) }))
        .unwrap_or(Json::Null);
    let parcels = parcel_views(tx, id).await?;
    // The checkout look (`storeCheckoutLook` + `withThemeLogo`).
    let look = match checkout_look(store) {
        Ok(l) => l,
        Err(Miss::Branding) => return Ok(Err("thank-you:branding")),
        Err(Miss::ThemeColour) => return Ok(Err("thank-you:theme-colour")),
        Err(Miss::Logo) => return Ok(Err("thank-you:logo")),
    };
    let mut input = json!({
        "order": order,
        "lines": lines,
        "payments": payments,
        "cards": cards,
        "images": images,
        "look": look,
        "shipTo": ship_to,
        "shipment": shipment,
        "parcels": parcels,
        "owned": owned,
        "paidAtGateway": at_gateway,
    });
    if let Some(why) = super::hand_back(&input) {
        return Ok(Err(why));
    }
    // `measured`: GrowthBook or an A/B rollout needs the test marker and the visitor id.
    if req.ab {
        return Ok(Err("thank-you:ab"));
    }
    let open = status == "open";
    // Cancel / Change address before it ships (`shopperOrderActions` → `OrderHelpPanel`).
    if open {
        let self_service = tx
            .query(
                "select coalesce((returns -> 'selfService' ->> 'cancel') = 'true', false) or coalesce((returns -> 'selfService' ->> 'changeAddress') = 'true', false) from store where id = $1",
                &[&tx.store],
            )
            .await?;
        if self_service.first().is_some_and(|r| r.get::<_, bool>(0)) {
            return Ok(Err("thank-you:self-service"));
        }
    }
    // The Cart drawer app's post-purchase offer (`requestCartDrawer` → `postPurchaseView`).
    if store.installed.iter().any(|a| a == "cart-upsell") {
        if req.cart_preview {
            return Ok(Err("thank-you:post-purchase"));
        }
        let on = tx
            .query(
                "select exists (select 1 from cart_drawer where role is not null and live is not null and (live -> 'postPurchase' ->> 'enabled') = 'true')",
                &[],
            )
            .await?;
        if on.first().is_some_and(|r| r.get::<_, bool>(0)) {
            return Ok(Err("thank-you:post-purchase"));
        }
    }
    // Links installed apps add (`getRegistries().orderLinks`).
    if store.installed.iter().any(|a| a == "affiliates") && affiliate_invites_on(tx).await? {
        return Ok(Err("thank-you:order-links"));
    }
    // `gst-invoices` `orderLinks` on the storefront surface: every issued invoice and credit note
    // of the order (a recorded outside one only once it has a PDF), oldest first.
    if store.installed.iter().any(|a| a == "gst-invoices") {
        match gst_links(tx, secret, id).await? {
            Some(links) if !links.is_empty() => input["links"] = Json::Array(links),
            Some(_) => {}
            None => return Ok(Err("thank-you:order-links")),
        }
    }
    let sale = match no_sale(tx, &input).await {
        Ok(no) => !no,
        Err(_) => return Ok(Err("thank-you:staff-check")),
    };
    let style = frame::branding_style(&input["look"]["branding"]);
    // `data.order.isTest || isDraft ? null : discoveryVisitor(storeId)` (a draft never gets here).
    let discovery = if input["order"]["isTest"].as_bool() == Some(true) { None } else { req.visitor.clone() };
    Ok(Ok(Loaded { input, style, sale, discovery }))
}

/// `gst-invoices` `orderLinks` on the storefront surface: every issued invoice and credit note
/// of the order (a recorded outside one only once it has a PDF), oldest first, signed. None when
/// Rust cannot draw them as Next does (`storefrontLink: false`, or no secret to sign with).
pub async fn gst_links(tx: &Tx<'_>, secret: &str, id: Uuid) -> Result<Option<Vec<Json>>, AnyErr> {
    let docs = tx
        .query(
            "select id, kind, number from invoice where order_id = $1 and kind in ('tax_invoice', 'credit_note') and status = 'issued' \
             and (source <> 'external' or pdf_status <> 'none') order by issued_at",
            &[&id],
        )
        .await?;
    if docs.is_empty() {
        return Ok(Some(vec![]));
    }
    let link_off = tx
        .query("select (settings -> 'storefrontLink') = 'false'::jsonb from invoice_settings where store_id = $1", &[&tx.store])
        .await?
        .first()
        .is_some_and(|r| r.get::<_, Option<bool>>(0) == Some(true));
    if link_off || secret.is_empty() {
        return Ok(None);
    }
    let now_s = (now_ms() / 1000.0).floor() as i64;
    Ok(Some(
        docs.iter()
            .map(|d| {
                let doc: Uuid = d.get(0);
                let kind: String = d.get(1);
                let label = if kind == "tax_invoice" { "Download invoice" } else { "Download credit note" };
                let number: Option<String> = d.get(2);
                json!({
                    "label": format!("{label} {}", number.unwrap_or_default()).trim().to_string(),
                    "url": document_link_path(secret, &tx.store.to_string(), &doc.to_string(), now_s),
                })
            })
            .collect(),
    ))
}

/// The Affiliates app's "Share and earn" link (`orderLinks` in plugin-affiliates `enrol.ts`) can
/// only show while the program is on and its invite mode is `invite`; its signed enrol token is
/// not ported, so such a store hands back. Any other stored value (or one `AffiliateSettingsSchema`
/// refuses, which Next reads as the defaults: invites off) adds no link.
pub async fn affiliate_invites_on(tx: &Tx<'_>) -> Result<bool, AnyErr> {
    let raw: Option<Json> = tx.query("select apps -> 'settings' -> 'affiliates' from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let Some(s) = raw else { return Ok(false) };
    let active = s.get("active").and_then(Json::as_bool).unwrap_or(true);
    let invite = s.pointer("/autoEnrol/mode").and_then(Json::as_str) == Some("invite");
    Ok(active && invite)
}

/// `LINK_TTL_SECONDS` of `@commerce/invoices/link`: 30 days.
const DOCUMENT_LINK_TTL_S: i64 = 60 * 60 * 24 * 30;

/// `documentLinkPath(secret, { storeId, documentId })`: `/documents/<id>?e=<expires>&t=<mac>`,
/// the mac the first 32 characters of base64url HMAC-SHA256 keyed with
/// HMAC-SHA256(secret, 'gst-invoices-download-link') over `<store>:<document>:<expires>`.
pub fn document_link_path(secret: &str, store: &str, document: &str, now_s: i64) -> String {
    use base64::Engine as _;
    use hmac::{Hmac, Mac};
    use sha2::Sha256;
    let mut k = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("any key length");
    k.update(b"gst-invoices-download-link");
    let key = k.finalize().into_bytes();
    let expires = now_s + DOCUMENT_LINK_TTL_S;
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(&key).expect("any key length");
    m.update(format!("{store}:{document}:{expires}").as_bytes());
    let mac = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(m.finalize().into_bytes());
    format!("/documents/{document}?e={expires}&t={}", &mac[..32])
}

/// Why the checkout look is not drawn by Rust.
pub enum Miss {
    /// A stored checkout branding Rust is unsure of.
    Branding,
    /// The theme's button colour Rust is unsure of.
    ThemeColour,
    /// A theme logo `ThemeSchema` would refuse (Next then draws the default theme).
    Logo,
}

/// The checkout's look (`storeCheckoutLook` + `withThemeLogo`) as the pages read it:
/// `{ branding, storeName, logoUrl, logoDarkUrl, contactPhone }`.
pub fn checkout_look(store: &Store<'_>) -> Result<Json, Miss> {
    let branding = match frame::look_branding(store.preferences, store.theme) {
        Ok(b) => b,
        Err("account:branding") => return Err(Miss::Branding),
        Err(_) => return Err(Miss::ThemeColour),
    };
    let saved_logo = store.preferences.pointer("/checkout/branding/logo/url").and_then(Json::as_str).filter(|u| !u.is_empty());
    // Next parses the theme with `ThemeSchema` (a logo without its `mediaId` or with an odd url
    // fails the whole document, and Next then draws the default theme): only a well-formed logo.
    let theme_logo = match store.theme.pointer("/brand/logo") {
        None | Some(Json::Null) => None,
        Some(l) if media_ref_ok(l) => l.get("url").and_then(Json::as_str),
        Some(_) => return Err(Miss::Logo),
    };
    let Some(logo) = saved_logo.or(theme_logo) else {
        // `withThemeLogo`: the imported theme's header logo and dark logo; with neither,
        // `CheckoutBrand` writes the store's name.
        let (light, dark) = store.theme_logos;
        return Ok(json!({ "branding": branding, "storeName": store.name, "logoUrl": light, "logoDarkUrl": dark, "contactPhone": store.phone }));
    };
    Ok(json!({ "branding": branding, "storeName": store.name, "logoUrl": logo, "logoDarkUrl": null, "contactPhone": store.phone }))
}

/// `MediaRefSchema`: a non-empty `mediaId` and an http(s) or root-relative `url`.
fn media_ref_ok(v: &Json) -> bool {
    let id_ok = v.get("mediaId").and_then(Json::as_str).is_some_and(|s| !s.is_empty());
    let url_ok = v.get("url").and_then(Json::as_str).is_some_and(|u| u.starts_with("http://") || u.starts_with("https://") || (u.starts_with('/') && !u.starts_with("//")));
    id_ok && url_ok
}

/// `orderParcelsView` (an emptied cancelled parcel left out there; every cancelled one is left out
/// by the pages' `shopperParcels`). The order page reads it too.
pub async fn parcel_views(tx: &Tx<'_>, id: Uuid) -> Result<Vec<Json>, AnyErr> {
    let mut parcels: Vec<Json> = vec![];
    let parcel_rows = tx
        .query(
            "select f.id, f.status, f.delivery_estimate, l.id, l.name, l.city, upper(nullif(trim(l.state_code), '')) \
             from fulfillment_order f join location l on l.id = f.location_id where f.order_id = $1 order by f.position",
            &[&id],
        )
        .await?;
    if !parcel_rows.is_empty() {
        let items = tx
            .query(
                "select fl.fulfillment_order_id, ol.title, ol.variant_title, fl.quantity::int8 from fulfillment_order_line fl \
                 join order_line ol on ol.id = fl.order_line_id where ol.order_id = $1 order by ol.id",
                &[&id],
            )
            .await?;
        for p in &parcel_rows {
            let pid: Uuid = p.get(0);
            let state: Option<String> = p.get(6);
            parcels.push(json!({
                "id": pid.to_string(),
                "status": p.get::<_, String>(1),
                "deliveryEstimate": p.get::<_, Option<Json>>(2),
                "locationId": p.get::<_, Uuid>(3).to_string(),
                "locationName": p.get::<_, String>(4),
                "city": p.get::<_, Option<String>>(5),
                "stateName": state.as_deref().and_then(state_names),
                "lines": items.iter().filter(|i| i.get::<_, Uuid>(0) == pid).map(|i| json!({
                    "title": i.get::<_, Option<String>>(1), "variantTitle": i.get::<_, Option<String>>(2), "quantity": i.get::<_, i64>(3),
                })).collect::<Vec<_>>(),
            }));
        }
    }
    Ok(parcels)
}

/// `INDIAN_STATE_NAMES` for a parcel's warehouse (only the name is read).
fn state_names(code: &str) -> Option<String> {
    let name = super::state_name_of(code)?;
    Some(name.to_string())
}

/// `noSaleReason(...) !== null`: marked as a replacement (or an exchange's new order), paid in
/// full with store credit, or placed with a staff member's email.
async fn no_sale(tx: &Tx<'_>, input: &Json) -> Result<bool, AnyErr> {
    let o = &input["order"];
    let id = Uuid::parse_str(o["id"].as_str().unwrap_or(""))?;
    let replaced = tx
        .query(
            "select exists (select 1 from order_replacement where store_id = $1 and order_id = $2) \
             or exists (select 1 from return_request where store_id = $1 and exchange_order_id = $2 and kind in ('exchange', 'warranty'))",
            &[&tx.store, &id],
        )
        .await?;
    if replaced.first().is_some_and(|r| r.get::<_, bool>(0)) {
        return Ok(true);
    }
    // `paymentMethodKey`: the recorded manual collection's method, else the provider.
    let total = o["totalPaise"].as_i64().unwrap_or(0);
    if total > 0 {
        let credit = tx
            .query(
                "select coalesce(sum(amount_paise), 0)::int8 from payment where order_id = $1 and status in ('captured', 'refunded') \
                 and coalesce(checkout_session -> 'collected' ->> 'method', provider) = 'store_credit'",
                &[&id],
            )
            .await?;
        if credit.first().map_or(0, |r| r.get::<_, i64>(0)) >= total {
            return Ok(true);
        }
    }
    let email = o["email"].as_str().map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty());
    if let Some(email) = email {
        let staff = tx
            .query(
                "select exists (select 1 from store_member m join \"user\" u on u.id = m.user_id where m.store_id = $1 and m.status = 'active' and lower(u.email) = $2)",
                &[&tx.store, &email],
            )
            .await?;
        if staff.first().is_some_and(|r| r.get::<_, bool>(0)) {
            return Ok(true);
        }
    }
    Ok(false)
}
