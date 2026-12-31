//! The product card's Quick add (`BlocksCardQuickAdd`, `card.rs`) made live without React: one
//! plain script, once per page, that listens on `document` (so cards a later page of the listing
//! or a filter brings in work too) for a click on a card button that carries `data-variant-id`.
//!
//! What it does, as `BlocksCardQuickAdd`'s `handleAdd` with the storefront's `addToCart`
//! (`StoreActionsProvider`):
//! - the button is disabled and reads "Quick add" (React's `adding` label) while it adds;
//! - `POST /theme-actions/cart-add {items:[{id, quantity:1}]}` (the route the product page's
//!   script uses, `product_script.rs`);
//! - added: the button reads "Added", the Pixels app's `AddToCart` is queued as `trackCommerce`
//!   does, the header's cart count is read again from `/cart.js` (`product_script::CART_COUNT`)
//!   and `commerce:cart-added` goes out with the button and variant (`announceCartAdded`: the
//!   cart drawer opens on it);
//! - refused: the button reads "Try again" and the shop's reason shows under it
//!   (`<p role="alert">`, removed on the next try).
use serde_json::Value as Json;

/// The script body (no `<script>` tag), or "" when no group holds a Quick add block.
pub fn script_body(groups: &[&[Json]]) -> String {
    let has = groups.iter().flat_map(|g| g.iter()).any(|i| i.to_string().contains("\"BlocksCardQuickAdd\""));
    if !has {
        return String::new();
    }
    SCRIPT.replace("  // __COUNT__\n", super::product_script::CART_COUNT)
}

/// `blocksCardContent.quickAdd` and `BUY.error` (blocks-pdp-styles.ts), as React draws them.
const SCRIPT: &str = r#"(function () {
  var ADDING = 'Quick add', ADDED = 'Added', FAILED = 'Try again';
  var ERROR = 'm-0! mt-2! text-sm text-[color-mix(in_oklab,#dc2626_85%,var(--foreground))]';
  // __COUNT__
  function refusal(btn, text) {
    var box = btn.parentElement;
    if (!box) return;
    var p = box.querySelector(':scope > p[role="alert"]');
    if (!text) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('p'); p.className = ERROR; p.setAttribute('role', 'alert'); box.appendChild(p); }
    p.textContent = text;
  }
  function track(id) {
    var d = { name: 'AddToCart', variantId: id, numItems: 1 }, w = window;
    w.__commerceTrack = w.__commerceTrack || [];
    w.__commerceTrack.push(d);
    if (w.__commerceTrack.length > 20) w.__commerceTrack.shift();
    w.dispatchEvent(new CustomEvent('commerce:track', { detail: d }));
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    var btn = t && t.closest ? t.closest('button[data-slot="button"][data-variant-id]') : null;
    if (!btn || btn.disabled) return;
    var id = btn.getAttribute('data-variant-id');
    if (!id) return;
    refusal(btn, null);
    btn.disabled = true;
    btn.textContent = ADDING;
    post('/theme-actions/cart-add', { items: [{ id: id, quantity: 1 }] }).then(function (res) {
      if (res.ok) return null;
      return res.json().then(function (b) { return (b && (b.description || b.message)) || ''; }, function () { return ''; });
    }, function () { return ''; }).then(function (no) {
      btn.disabled = false;
      if (no !== null) { btn.textContent = FAILED; refusal(btn, no); return; }
      btn.textContent = ADDED;
      track(id);
      count();
      window.dispatchEvent(new CustomEvent('commerce:cart-added', { detail: { button: btn, variantId: id } }));
    });
  });
})();
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_with_a_quick_add_block() {
        let none = [json!({ "type": "BlocksProductGrid", "props": { "content": [] } })];
        assert_eq!(script_body(&[&none]), "");
        let card = [json!({ "type": "BlocksProductGrid", "props": { "content": [{ "type": "BlocksCardQuickAdd", "props": {} }] } })];
        let body = script_body(&[&[], &card]);
        assert!(body.contains("'/theme-actions/cart-add'") && body.contains("button[data-slot=\"button\"][data-variant-id]"));
        // The shared cart count is put in, not left as its marker.
        assert!(body.contains("function count()") && body.contains("function post(") && !body.contains("__COUNT__"));
        assert!(body.contains("'commerce:cart-added'") && body.contains("name: 'AddToCart'"));
    }
}
