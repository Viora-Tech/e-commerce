//! Inbox cart lines (`postChatCartLine`, apps/storefront/src/lib/inbox.ts, and the
//! `chatCartLine` helper of lib/cart-actions.ts): a browser that has chatted (`wc_chat`) gets
//! each cart change as a line in its open conversation, with the cart id so the staff panel
//! shows the live cart. Steps, as Next runs them after the cart write:
//!
//! 1. `chatIdentity`: the cookie's hash (`hashChatToken`: sha256 hex of a 32-64 character
//!    token, else none) and the `wc_customer` session's shopper (`currentCustomer`); neither:
//!    nothing. Both: the guest's threads join the customer first (`mergeGuestConversation`).
//! 2. `postCartEvent` + `findShopperConversation` in one transaction: the line goes into the
//!    shopper's latest OPEN thread (`appendMessage`, a system `cart_event` message, the thread's
//!    `updated_at` only), then the latest thread of any status is read for the events.
//! 3. `publishInboxEvents(messageEvents(...))`: the message and the thread row on
//!    `inbox:<store>`, the shopper's view on `conv:<id>` unless the thread is blocked, as
//!    `JSON.stringify` writes them (payload keys in jsonb order). No Redis: nothing published.
//!
//! Every failure past the cookie check is swallowed (a cart change never fails because of its
//! chat line), as in Next. A `wc_chat` cookie Rust cannot read exactly like Next's cookie jar
//! (sent twice, a bare name, `%` escapes, spaces or other odd bytes) hands the action back.
use super::db::{write_tx, WTx};
use super::{cookie, Ctx, NEW_ID};
use crate::AnyErr;
use axum::http::{header, HeaderMap};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

pub const CHAT_COOKIE: &str = "wc_chat";

/// The chat cookie as `hasChatCookie` / `chatIdentity` read it.
#[derive(Debug, PartialEq)]
pub enum ChatCookie {
    /// No cookie, or an empty one: no chat line, no query.
    None,
    Token(String),
    /// Next's jar might read it otherwise: hand the action to Next.
    Unsure,
}

/// `cookies().get('wc_chat')?.value`, or `Unsure` where Rust and Next's `parseCookie` could
/// disagree (the last of two wins there, a bare name reads `"true"`, values are URI-decoded).
pub fn chat_cookie(headers: &HeaderMap) -> ChatCookie {
    let mut seen = 0;
    for raw in headers.get_all(header::COOKIE).iter() {
        let Ok(v) = raw.to_str() else {
            // Not visible ASCII: Rust's own reader skips the header, Next may not.
            if raw.as_bytes().windows(CHAT_COOKIE.len()).any(|w| w == CHAT_COOKIE.as_bytes()) {
                return ChatCookie::Unsure;
            }
            continue;
        };
        for pair in v.split(';') {
            let pair = pair.trim();
            if pair == CHAT_COOKIE {
                return ChatCookie::Unsure;
            }
            if pair.split_once('=').is_some_and(|(k, _)| k == CHAT_COOKIE) {
                seen += 1;
            }
        }
    }
    if seen > 1 {
        return ChatCookie::Unsure;
    }
    match cookie(headers, CHAT_COOKIE) {
        None | Some("") => ChatCookie::None,
        Some(v) if v.bytes().all(|b| b.is_ascii_graphic() && b != b'%' && b != b'"' && b != b',' && b != b'\\') => {
            ChatCookie::Token(v.to_string())
        }
        Some(_) => ChatCookie::Unsure,
    }
}

/// `hashChatToken`: what Inbox stores for a chat token (the cookie has no spaces to trim).
pub fn hash_chat_token(token: &str) -> Option<String> {
    let n = token.encode_utf16().count();
    if !(32..=64).contains(&n) {
        return None;
    }
    Some(Sha256::digest(token.as_bytes()).iter().map(|b| format!("{b:02x}")).collect())
}

/// `ShopperIdentity`.
#[derive(Clone, Debug)]
struct Who {
    customer: Option<Uuid>,
    visitor_key_hash: Option<String>,
}

/// `CartEvent`.
pub struct CartEvent {
    pub action: &'static str,
    pub variant: Uuid,
    pub title: String,
    pub quantity: i64,
    pub cart: Uuid,
}

impl CartEvent {
    /// `{ ...event }` as stored (jsonb keeps no key order).
    fn payload(&self) -> Value {
        json!({
            "action": self.action,
            "variantId": self.variant.to_string(),
            "title": self.title,
            "quantity": self.quantity,
            "cartId": self.cart.to_string(),
        })
    }

    /// The payload as Next publishes it: read back from jsonb (keys by length, then bytes),
    /// then `JSON.stringify`.
    fn payload_json(&self) -> String {
        jsonb_object(vec![
            ("action", json!(self.action)),
            ("variantId", json!(self.variant.to_string())),
            ("title", json!(self.title)),
            ("quantity", json!(self.quantity)),
            ("cartId", json!(self.cart.to_string())),
        ])
    }
}

/// An object written with jsonb's key order (shorter keys first, then byte order), as
/// `JSON.stringify` writes what node-postgres parsed from a jsonb column.
fn jsonb_object(mut pairs: Vec<(&str, Value)>) -> String {
    pairs.sort_by(|a, b| a.0.len().cmp(&b.0.len()).then_with(|| a.0.as_bytes().cmp(b.0.as_bytes())));
    let parts: Vec<String> = pairs.iter().map(|(k, v)| format!("{}:{}", js(k), v)).collect();
    format!("{{{}}}", parts.join(","))
}

/// `JSON.stringify` of a string.
fn js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into())
}

/// JSON `null` or a string.
fn js_opt(s: &Option<String>) -> String {
    s.as_deref().map(js).unwrap_or_else(|| "null".into())
}

/// `new Date()` as Next writes it: a whole millisecond.
const AT_MS: &str = "(timestamptz 'epoch' + $MS::int8 * interval '1 millisecond')";

fn at(param: usize) -> String {
    AT_MS.replace("$MS", &format!("${param}"))
}

/// `Date.prototype.toISOString` of a timestamptz column.
const ISO: &str = "to_char(created_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')";

/// The cart's line title as `chatCartLine` finds it: `getCart` (an open cart is re-priced and
/// written), then the first line of the variant, its product's title; '' when none.
pub(super) async fn line_title(ctx: &Ctx, cart: Uuid, variant: Uuid) -> Result<String, AnyErr> {
    let c = ctx.st.pool.get().await?;
    write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        if super::cart::get_cart(tx, cart).await?.is_none() {
            return Ok(String::new());
        }
        let rows = tx
            .query(
                "select p.title from cart_line l inner join variant v on v.id = l.variant_id \
                 inner join product p on p.id = v.product_id where l.cart_id = $1 and l.variant_id = $2 limit 1",
                &[&cart, &variant],
            )
            .await?;
        Ok::<_, AnyErr>(rows.first().map(|r| r.get::<_, String>(0)).unwrap_or_default())
    })
}

/// `setQuantityAction`'s look before the change (only for a browser that chatted): `getCart`
/// (re-priced, written), then the line's variant and product title.
pub(super) async fn line_before(ctx: &Ctx, cart: Uuid, line: Uuid) -> Result<Option<(Uuid, String)>, AnyErr> {
    let c = ctx.st.pool.get().await?;
    write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        if super::cart::get_cart(tx, cart).await?.is_none() {
            return Ok(None);
        }
        let rows = tx
            .query(
                "select l.variant_id, p.title from cart_line l inner join variant v on v.id = l.variant_id \
                 inner join product p on p.id = v.product_id where l.cart_id = $1 and l.id = $2",
                &[&cart, &line],
            )
            .await?;
        Ok::<_, AnyErr>(rows.first().map(|r| (r.get(0), r.get(1))))
    })
}

/// `postChatCartLine`: never fails the cart change.
pub(super) async fn post_cart_line(ctx: &Ctx, token: &str, event: CartEvent) {
    if let Err(e) = post(ctx, token, &event).await {
        eprintln!("could not post an inbox cart line: {e}");
    }
}

async fn post(ctx: &Ctx, token: &str, event: &CartEvent) -> Result<(), AnyErr> {
    // `chatIdentity`.
    let visitor_key_hash = hash_chat_token(token);
    let session = cookie(&ctx.headers, "wc_customer").filter(|t| !t.is_empty()).map(str::to_string);
    let c = ctx.st.pool.get().await?;
    let customer = match session {
        None => None,
        Some(t) => {
            let secret = ctx.st.secret.clone();
            write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
                super::checkout::store_credit::session_customer(tx, Some(&t), &secret).await
            })?
        }
    };
    if visitor_key_hash.is_none() && customer.is_none() {
        return Ok(());
    }
    if let (Some(h), Some(id)) = (&visitor_key_hash, customer) {
        write_tx!(&c, ctx.store, ctx.catalog, |tx| async { merge_guest_conversation(tx, h, id).await })?;
    }
    let who = Who { customer, visitor_key_hash };
    let posted: Option<(Message, Conversation)> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let Some(message) = post_cart_event(tx, &who, event).await? else { return Ok(None) };
        let conversation = find_shopper_conversation(tx, &who).await?;
        Ok::<_, AnyErr>(conversation.map(|c| (message, c)))
    })?;
    drop(c);
    if let Some((message, conversation)) = posted {
        publish(&message_events(ctx.store, &conversation, &message, &event.payload_json())).await;
    }
    Ok(())
}

/// The columns of `inbox_message` the events read.
struct Message {
    id: Uuid,
    conversation: Uuid,
    sender: String,
    member_user_id: Option<String>,
    kind: String,
    body: String,
    client_id: Option<String>,
    delivery_status: Option<String>,
    created_at: String,
}

/// The columns of `inbox_conversation` the events read.
struct Conversation {
    id: Uuid,
    status: String,
    unread_staff: i32,
}

/// `postCartEvent`: the shopper's latest open thread gets the line; None when they have none.
async fn post_cart_event(tx: &WTx<'_>, who: &Who, event: &CartEvent) -> Result<Option<Message>, AnyErr> {
    let rows = match (&who.customer, &who.visitor_key_hash) {
        (Some(c), _) => {
            tx.query(
                "select id from inbox_conversation where customer_id = $1 and status = 'open' \
                 order by last_message_at desc limit 1",
                &[c],
            )
            .await?
        }
        (None, Some(h)) => {
            tx.query(
                "select id from inbox_conversation where visitor_key_hash = $1 and customer_id is null and status = 'open' \
                 order by last_message_at desc limit 1",
                &[h],
            )
            .await?
        }
        (None, None) => return Ok(None),
    };
    let Some(open) = rows.first().map(|r| r.get::<_, Uuid>(0)) else { return Ok(None) };
    let now = crate::platform::now_ms() as i64;
    let payload = event.payload();
    let rows = tx
        .query(
            &format!(
                "insert into inbox_message (id, store_id, conversation_id, sender, kind, body, payload, created_at) \
                 values ({NEW_ID}, $1, $2, 'system', 'cart_event', '', $3, {}) \
                 returning id, conversation_id, sender, member_user_id, kind, body, client_id, delivery_status, {ISO}",
                at(4)
            ),
            &[&tx.store, &open, &payload, &now],
        )
        .await?;
    let r = rows.first().ok_or("inbox message insert returned nothing")?;
    let message = Message {
        id: r.get(0),
        conversation: r.get(1),
        sender: r.get(2),
        member_user_id: r.get(3),
        kind: r.get(4),
        body: r.get(5),
        client_id: r.get(6),
        delivery_status: r.get(7),
        created_at: r.get(8),
    };
    // A system line: neither unread count nor the list preview moves.
    tx.execute(&format!("update inbox_conversation set updated_at = {} where id = $1", at(2)), &[&open, &now]).await?;
    Ok(Some(message))
}

/// `findShopperConversation`: the shopper's latest thread of any status (`canShopperAccess`).
async fn find_shopper_conversation(tx: &WTx<'_>, who: &Who) -> Result<Option<Conversation>, AnyErr> {
    const COLS: &str = "id, status, unread_staff, customer_id, visitor_key_hash";
    let rows = match (&who.customer, &who.visitor_key_hash) {
        (Some(c), _) => {
            tx.query(
                &format!("select {COLS} from inbox_conversation where customer_id = $1 order by last_message_at desc, id desc limit 1"),
                &[c],
            )
            .await?
        }
        (None, Some(h)) => {
            tx.query(
                &format!(
                    "select {COLS} from inbox_conversation where visitor_key_hash = $1 and customer_id is null \
                     order by last_message_at desc, id desc limit 1"
                ),
                &[h],
            )
            .await?
        }
        (None, None) => return Ok(None),
    };
    let Some(r) = rows.first() else { return Ok(None) };
    let owner: Option<Uuid> = r.get(3);
    let hash: Option<String> = r.get(4);
    let access = match owner {
        Some(o) => who.customer == Some(o),
        None => who.visitor_key_hash.is_some() && who.visitor_key_hash == hash,
    };
    Ok(access.then(|| Conversation { id: r.get(0), status: r.get(1), unread_staff: r.get(2) }))
}

/// `mergeGuestConversation`: the guest's threads join the signed-in customer. When the customer
/// already has an open thread, the guest's open thread's messages move into it under a
/// "merged_guest" line and the guest thread goes.
async fn merge_guest_conversation(tx: &WTx<'_>, visitor_key_hash: &str, customer: Uuid) -> Result<(), AnyErr> {
    // `openGuest.lastMessageAt.toISOString()`: a JS Date keeps whole milliseconds.
    let guest = tx
        .query(
            "select id, status, unread_staff, (extract(epoch from date_trunc('milliseconds', last_message_at)) * 1000)::int8 \
             from inbox_conversation where visitor_key_hash = $1 and customer_id is null and status <> 'blocked'",
            &[&visitor_key_hash],
        )
        .await?;
    if guest.is_empty() {
        return Ok(());
    }
    let c = tx.query("select email, name from customer where id = $1", &[&customer]).await?;
    let Some(c) = c.first() else { return Ok(()) };
    let email: Option<String> = c.get(0);
    let name: Option<String> = c.get(1);
    let target = tx
        .query(
            "select id from inbox_conversation where customer_id = $1 and status = 'open' order by last_message_at desc limit 1",
            &[&customer],
        )
        .await?;
    let target: Option<Uuid> = target.first().map(|r| r.get(0));
    let open_guest = guest.iter().find(|g| g.get::<_, String>(1) == "open");
    let mut gone: Option<Uuid> = None;
    if let (Some(target), Some(g)) = (target, open_guest) {
        let from: Uuid = g.get(0);
        let unread: i32 = g.get(2);
        let last_ms: i64 = g.get(3);
        let moved = tx.query("select count(*)::int8 from inbox_message where conversation_id = $1", &[&from]).await?;
        let count: i64 = moved.first().map(|r| r.get(0)).unwrap_or(0);
        // `appendMessage` of a system line: the thread's `updated_at` only.
        let now = crate::platform::now_ms() as i64;
        let payload = json!({ "event": "merged_guest", "from": from.to_string(), "count": count });
        tx.execute(
            &format!(
                "insert into inbox_message (id, store_id, conversation_id, sender, kind, body, payload, created_at) \
                 values ({NEW_ID}, $1, $2, 'system', 'system', '', $3, {})",
                at(4)
            ),
            &[&tx.store, &target, &payload, &now],
        )
        .await?;
        tx.execute(&format!("update inbox_conversation set updated_at = {} where id = $1", at(2)), &[&target, &now]).await?;
        // Client ids are per conversation; a moved one could clash, so they are dropped.
        tx.execute("update inbox_message set conversation_id = $1, client_id = null where conversation_id = $2", &[&target, &from])
            .await?;
        let now = crate::platform::now_ms() as i64;
        tx.execute(
            &format!(
                "update inbox_conversation set unread_staff = unread_staff + $2, \
                 last_message_at = greatest(last_message_at, {}), updated_at = {} where id = $1",
                at(3),
                at(4)
            ),
            &[&target, &unread, &last_ms, &now],
        )
        .await?;
        tx.execute("delete from inbox_conversation where id = $1", &[&from]).await?;
        gone = Some(from);
    }
    let rest: Vec<Uuid> = guest.iter().map(|g| g.get::<_, Uuid>(0)).filter(|id| Some(*id) != gone).collect();
    if !rest.is_empty() {
        let now = crate::platform::now_ms() as i64;
        tx.execute(
            &format!(
                "update inbox_conversation set customer_id = $2, contact_verified = true, contact_email = $3, \
                 contact_name = coalesce(contact_name, $4), updated_at = {} where id = any($1)",
                at(5)
            ),
            &[&rest, &customer, &email, &name, &now],
        )
        .await?;
    }
    Ok(())
}

/// `messageEvents`: (channel, `JSON.stringify(event)`) in publish order.
fn message_events(store: Uuid, conversation: &Conversation, m: &Message, payload: &str) -> Vec<(String, String)> {
    let cid = js(&conversation.id.to_string());
    let store_channel = format!("inbox:{store}");
    let view = format!(
        "{{\"id\":{},\"conversationId\":{},\"sender\":{},\"memberUserId\":{},\"kind\":{},\"body\":{},\"payload\":{payload},\"clientId\":{},\"deliveryStatus\":{},\"createdAt\":{}}}",
        js(&m.id.to_string()),
        js(&m.conversation.to_string()),
        js(&m.sender),
        js_opt(&m.member_user_id),
        js(&m.kind),
        js(&m.body),
        js_opt(&m.client_id),
        js_opt(&m.delivery_status),
        js(&m.created_at),
    );
    let mut out = vec![
        (store_channel.clone(), format!("{{\"type\":\"message\",\"conversationId\":{cid},\"message\":{view}}}")),
        (
            store_channel,
            format!(
                "{{\"type\":\"conversation\",\"conversationId\":{cid},\"status\":{},\"unreadStaff\":{}}}",
                js(&conversation.status),
                conversation.unread_staff
            ),
        ),
    ];
    // A spam thread stays silent; notes never leave the staff side.
    if m.kind != "note" && conversation.status != "blocked" {
        let shopper = format!(
            "{{\"id\":{},\"sender\":{},\"kind\":{},\"body\":{},\"payload\":{payload},\"clientId\":{},\"createdAt\":{}}}",
            js(&m.id.to_string()),
            js(&m.sender),
            js(&m.kind),
            js(&m.body),
            js_opt(&m.client_id),
            js(&m.created_at),
        );
        out.push((
            format!("conv:{}", conversation.id),
            format!("{{\"type\":\"message\",\"conversationId\":{cid},\"message\":{shopper}}}"),
        ));
    }
    out
}

/// `publishInboxEvents`: each event in turn; a failure is ignored (clients replay or poll).
async fn publish(events: &[(String, String)]) {
    let Some(r) = super::redis::shared() else { return };
    for (channel, event) in events {
        let _ = r.pipeline(&[vec!["PUBLISH".into(), channel.clone(), event.clone()]]).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn h(v: &str) -> HeaderMap {
        let mut m = HeaderMap::new();
        m.insert(header::COOKIE, HeaderValue::from_str(v).unwrap());
        m
    }

    #[test]
    fn cookie_reading() {
        assert_eq!(chat_cookie(&HeaderMap::new()), ChatCookie::None);
        assert_eq!(chat_cookie(&h("wc_cart=x; wc_chat=")), ChatCookie::None);
        assert_eq!(chat_cookie(&h("wc_chat=abc_DEF-1")), ChatCookie::Token("abc_DEF-1".into()));
        assert_eq!(chat_cookie(&h("wc_chat=a; wc_chat=b")), ChatCookie::Unsure);
        assert_eq!(chat_cookie(&h("a=1; wc_chat")), ChatCookie::Unsure);
        assert_eq!(chat_cookie(&h("wc_chat=a%20b")), ChatCookie::Unsure);
    }

    #[test]
    fn token_hash() {
        assert_eq!(hash_chat_token(&"a".repeat(31)), None);
        assert_eq!(hash_chat_token(&"a".repeat(65)), None);
        // sha256("a" x 32)
        assert_eq!(
            hash_chat_token(&"a".repeat(32)).as_deref(),
            Some("3ba3f5f43b92602683c19aee62a20342b084dd5971ddd33808d81a328879a547")
        );
    }

    #[test]
    fn jsonb_key_order() {
        let e = CartEvent { action: "add", variant: Uuid::nil(), title: "Pad \"XL\"".into(), quantity: 2, cart: Uuid::max() };
        assert_eq!(
            e.payload_json(),
            "{\"title\":\"Pad \\\"XL\\\"\",\"action\":\"add\",\"cartId\":\"ffffffff-ffff-ffff-ffff-ffffffffffff\",\"quantity\":2,\"variantId\":\"00000000-0000-0000-0000-000000000000\"}"
        );
    }
}
