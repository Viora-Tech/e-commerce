/**
 * The Cart drawer & upsells app's drawer on a page with no React: the plain HTML pages and the
 * pages Rust draws (owner, 31 Dec 2026: "whatever opens on Next must be exactly what opens on
 * Rust"). Those pages carry the drawer's loader inside `liquidShim` (`CART_FRAME_LOADER`, on when
 * the shim's config has `cartFrame`), and the drawer itself is the React page's own
 * `CartUpsellDrawer`, drawn by Next in a same-origin frame at `CART_FRAME_PATH`
 * (`app/-d/[storeId]`), as the Inbox chat does (`lib/inbox-frame.ts`). The frame fills the
 * window, transparent and hidden, and shows only while its drawer is open, so the shopper sees
 * the same drawer, contents and behaviour as on the React page. The two sides talk with
 * `postMessage`, always checked against this origin.
 *
 * `cartFrame` in the shim's config, set only by the plain HTML page and Rust:
 * - `true`: a drawer may be live (the app is installed and Version A is published). The loader
 *   warms the frame once the page has loaded and the browser is idle, on a page with something to
 *   add (`ADD_TO_CART_SELECTOR`), unless the shopper asked to save data or is on a 2G link, or
 *   the browser is a crawler (`navigator.webdriver`, or a user agent `isBotUserAgent` calls a bot:
 *   owner, 1 Jan 2027, a crawler that runs scripts would cost a Next render per page view); else
 *   (and in any case) on the first press of a button or the cart link. It sends the frame every add and
 *   every click on a link to the cart page, and shows it while the drawer is open. The frame
 *   answers which drawer this shopper gets (`requestCartDrawer`: A/B arm, Open on add); when it
 *   has none, or does not answer in 6 s, the add is handled as with `false`.
 * - `false`: no drawer. An add opens the cart page, as `ThemeCartAdded` does on the React page
 *   under an imported theme; but with `cartStay` (set by Rust on a Blocks theme page, owner
 *   31 Dec 2026) the shopper stays on the page: the add-to-cart animation plays and the page's
 *   own script updates the header count (the imported shell's own forms, detail `theme: true`,
 *   still open the cart page).
 * A store whose sticky cart button is on, or a browser holding the drawer's preview link, goes
 * to the React page instead (`x-plain-skip-reason` `cart-sticky` / `cart-preview`).
 */

import { BOT_USER_AGENT } from '@commerce/core/marketing'

/** The public path of the cart frame (after the market prefix); the proxy rewrites it to `/-d/<store>`. */
export const CART_FRAME_PATH = '/cart/drawer-frame'

/** The key every cart frame message carries, so other `message` events are ignored. */
const CART_MESSAGE_KEY = 'wcCart'

/**
 * An imported theme's own cart drawer, cart notification and free-shipping bar (Dawn and its
 * family, plus the common app slots): hidden while the Cart drawer app's drawer is live, so a
 * shopper never sees two carts or two different free-shipping messages.
 */
export const THEME_CART_HIDE_CSS =
  'cart-drawer,cart-notification,#CartDrawer,#cart-notification,.cart-notification-wrapper,.free-shipping-bar,.cart-drawer__free-shipping{display:none!important}'

/** Page → frame. */
export type CartPageMessage =
  | {
      /** A card's Quick add was pressed: the drawer opens now with this line (`CartAddingDetail`). */
      wcCart: 'adding'
      line: {
        variantId: string
        title: string
        /** The variant's name, null for a product's only variant. */
        variantTitle: string | null
        imageUrl: string | null
        handle: string | null
        quantity: number
        priceText: string | null
      }
    }
  | { wcCart: 'failed'; variantId: string; error: string }
  | {
      wcCart: 'added'
      variantId: string | null
      /** The product picture's box on the page and its address, for the flight. */
      rect: { left: number; top: number; width: number; height: number } | null
      src: string | null
    }
  | { wcCart: 'open' }

/** Frame → page. */
export type CartFrameMessage =
  | {
      wcCart: 'ready'
      /** This shopper gets a drawer; false sends adds to the cart page. */
      drawer: boolean
      openOnAdd: boolean
      motion: 'off' | 'simple' | 'fly'
    }
  | { wcCart: 'open' }
  | { wcCart: 'closed' }

/** A message from the other side of the cart frame, or null for anything else. */
export function cartMessageOf(data: unknown): CartPageMessage | CartFrameMessage | null {
  if (!data || typeof data !== 'object') return null
  const kind = (data as Record<string, unknown>)[CART_MESSAGE_KEY]
  return typeof kind === 'string' ? (data as CartPageMessage | CartFrameMessage) : null
}

/**
 * What makes a page one with Add to cart, for warming the frame early: an imported theme's
 * product or card form (the renderer writes its `/cart/add` as `/theme-actions/cart-add`, local
 * end-to-end check 1 Jan 2027: Glide's card Quick add forms never warmed it), a Blocks product
 * page's buy buttons, a card's Quick add (`card_script.rs`).
 */
export const ADD_TO_CART_SELECTOR =
  'form[action*="/cart/add"],form[action*="/theme-actions/cart-add"],[data-slot="buy-buttons"],button[data-variant-id],button[name="add"]'

/** How long an idle callback may wait, and the wait where the browser has none (Safari). */
const WARM_IDLE_TIMEOUT_MS = 3000
const WARM_FALLBACK_MS = 1500

/** The frame's look: the whole window, see-through, shown only with `is-open`. */
const FRAME_CSS =
  '#wc-cart-frame{position:fixed!important;inset:0;width:100%;height:100%;border:0!important;margin:0!important;padding:0!important;max-width:none!important;max-height:none!important;z-index:2147483000!important;background:transparent!important;color-scheme:normal;visibility:hidden;pointer-events:none}#wc-cart-frame.is-open{visibility:visible;pointer-events:auto}'

/**
 * The loader, inside the shim's function (it reads `config` and `prefix`). The header count
 * after the drawer closes is read from `/cart.js` and written where Rust's product script writes
 * it (`[data-cart-count]`, the Blocks header's badge).
 */
export const CART_FRAME_LOADER = `
  function noDrawer(d) { if (!config.cartStay || (d && d.theme)) location.href = prefix + '/cart'; }
  if (config.cartFrame === false) {
    window.addEventListener('commerce:cart-added', function (e) { noDrawer(e && e.detail); });
  } else if (config.cartFrame === true) (function () {
    var frame = null, state = null, queue = [], shown = false, back = null, timer = 0;
    var sheet = document.createElement('style');
    sheet.textContent = ${JSON.stringify(THEME_CART_HIDE_CSS + FRAME_CSS)};
    (document.head || document.documentElement).appendChild(sheet);
    function ensure() {
      if (frame || !document.body) return;
      frame = document.createElement('iframe');
      frame.id = 'wc-cart-frame';
      frame.setAttribute('title', 'Cart');
      frame.setAttribute('tabindex', '-1');
      frame.src = prefix + ${JSON.stringify(CART_FRAME_PATH)};
      document.body.appendChild(frame);
      timer = setTimeout(function () { if (!state) { state = { drawer: false }; flush(); } }, 6000);
    }
    function flush() { queue.splice(0).forEach(function (fn) { fn(); }); }
    function when(fn) { if (state) fn(); else { queue.push(fn); ensure(); } }
    function post(m) { if (frame && frame.contentWindow) frame.contentWindow.postMessage(m, location.origin); }
    function count() {
      fetch('/cart.js', { headers: { accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (c) {
        var n = c && typeof c.item_count === 'number' ? c.item_count : null;
        if (n === null) return;
        document.querySelectorAll('[data-cart-count]').forEach(function (el) { el.textContent = n > 0 ? String(n) : ''; });
        document.querySelectorAll('a[href="/cart"] > span.absolute:not([data-cart-count])').forEach(function (el) {
          el.textContent = n > 99 ? '99+' : String(n);
          el.hidden = n <= 0;
        });
      }).catch(function () {});
    }
    function show(on) {
      if (!frame || on === shown) return;
      shown = on;
      frame.classList.toggle('is-open', on);
      document.documentElement.classList.toggle('cart-drawer-open', on);
      document.documentElement.style.overflow = on ? 'hidden' : '';
      if (on) { back = document.activeElement; frame.focus(); return; }
      if (back && back.focus) back.focus({ preventScroll: true });
      count();
    }
    function cartLink(target) {
      var a = target && target.closest ? target.closest('a[href]') : null;
      if (!a) return null;
      if (a.classList.contains('header__cart-link')) return a;
      try {
        var url = new URL(a.href, location.href);
        var path = url.pathname.replace(/\\/$/, '');
        return url.origin === location.origin && (path === '/cart' || path === prefix + '/cart') ? a : null;
      } catch (e) { return null; }
    }
    window.__commerceCartFrame = { owns: function () { return !!(state && state.drawer && state.openOnAdd); } };
    window.addEventListener('message', function (e) {
      if (!frame || e.source !== frame.contentWindow || e.origin !== location.origin) return;
      var d = e.data || {};
      if (d.wcCart === 'ready') {
        clearTimeout(timer);
        state = { drawer: d.drawer === true, openOnAdd: d.openOnAdd === true };
        if (state.drawer && /^(off|simple|fly)$/.test(d.motion)) window.__commerceCartMotion = d.motion;
        flush();
      } else if (d.wcCart === 'open') show(true);
      else if (d.wcCart === 'closed') show(false);
    });
    // At the press: the drawer opens with the line before the cart answers (owner, 31 Dec 2026).
    window.addEventListener('commerce:cart-adding', function (e) {
      var d = (e && e.detail) || {};
      if (!d.variantId) return;
      when(function () {
        if (!state.drawer || !state.openOnAdd) return;
        post({ wcCart: 'adding', line: { variantId: String(d.variantId), title: String(d.title || ''), variantTitle: d.variantTitle ? String(d.variantTitle) : null, imageUrl: d.imageUrl || null, handle: d.handle || null, quantity: d.quantity > 0 ? d.quantity : 1, priceText: d.priceText || null } });
      });
    });
    window.addEventListener('commerce:cart-add-failed', function (e) {
      var d = (e && e.detail) || {};
      if (!d.variantId) return;
      when(function () { if (state.drawer) post({ wcCart: 'failed', variantId: String(d.variantId), error: String(d.error || '') }); });
    });
    window.addEventListener('commerce:cart-added', function (e) {
      var d = (e && e.detail) || {};
      var from = window.__commerceCartMotionSource ? window.__commerceCartMotionSource(d) : null;
      when(function () {
        if (!state.drawer) { noDrawer(d); return; }
        post({ wcCart: 'added', variantId: d.variantId || null, rect: from ? from.rect : null, src: from ? from.src : null });
      });
    });
    document.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      var a = cartLink(e.target);
      if (!a || (state && !state.drawer)) return;
      e.preventDefault();
      e.stopPropagation();
      var href = a.href;
      when(function () { if (state.drawer) post({ wcCart: 'open' }); else location.href = href; });
    }, true);
    document.addEventListener('pointerdown', function (e) {
      var t = e.target;
      if (t && t.closest && (t.closest('button,[type="submit"]') || cartLink(t))) ensure();
    }, { capture: true, passive: true });
    // Warmed ahead, so the first add opens the drawer at once (local test, 31 Dec 2026: ~1.4 s
    // cold): after \`load\`, when the browser is idle, in a tab the shopper sees, on a page with
    // something to add, and never on Save-Data or a 2G link (the press builds it there, as
    // before). The frame only draws the drawer closed: no cart read and no stats until it opens.
    // Never for a crawler that runs scripts (owner, 1 Jan 2027): automation says so in
    // \`navigator.webdriver\`, the rest by user agent, the same list the server's bot checks use.
    function crawler() {
      var ua = String(navigator.userAgent || '').trim();
      return navigator.webdriver === true || !ua || ${String(BOT_USER_AGENT)}.test(ua);
    }
    function warm() {
      if (frame || crawler()) return;
      if (document.visibilityState === 'hidden') {
        document.addEventListener('visibilitychange', function seen() {
          if (document.visibilityState === 'hidden') return;
          document.removeEventListener('visibilitychange', seen);
          idle();
        });
        return;
      }
      var c = navigator.connection;
      if (c && (c.saveData || /2g$/.test(c.effectiveType || ''))) return;
      if (document.querySelector(${JSON.stringify(ADD_TO_CART_SELECTOR)})) ensure();
    }
    function idle() {
      if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: ${WARM_IDLE_TIMEOUT_MS} });
      else setTimeout(warm, ${WARM_FALLBACK_MS});
    }
    if (document.readyState === 'complete') idle();
    else window.addEventListener('load', idle, { once: true });
  })();
`
