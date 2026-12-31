/**
 * The add-to-cart animation (owner, 31 Dec 2026, "option 3", modelled on glasspad.com): one
 * plain-JS script for every storefront page, the React ones (the store layout), the plain HTML
 * ones and the pages Rust draws (both get it inside `liquidShim`, `generated/shim.js`), and the
 * cart frame. It listens for `commerce:cart-added` (`announceCartAdded`, whose detail may carry
 * the button, the product picture or its box, and the variant) and plays:
 *
 * - Simple (the default, also with no Cart drawer app): the button dips to 0.97 for 110ms and
 *   springs back, a tick draws itself on the button (280ms) and fades away, and the header's
 *   cart badge pops (0.55 → 1.15 → 1, 360ms) when its number changes.
 * - Fly, on top: a copy of the product picture flies in a small arc (460ms,
 *   cubic-bezier(.16,0,.1,1), about 10px up at 35%) to the new line's picture in the open cart
 *   drawer, or to the header's cart icon when no drawer opens; where it lands pops (1.04 → 1,
 *   140ms) and one shine crosses it; the badge's number and the drawer's total roll like an
 *   odometer (old out 160ms, new in 240ms).
 * - Off: nothing.
 *
 * The level is `window.__commerceCartMotion` ('off' | 'simple' | 'fly'), set by the live Cart
 * drawer app (the drawer, or the cart frame's loader); unset is Simple. Nothing moves under
 * prefers-reduced-motion. Web Animations only (`element.animate`): the pages Rust and the plain
 * route draw carry the theme's CSS, not ours, so no class or keyframe can be relied on, and the
 * page's own markup is never changed (the copies, tick and shine are fixed overlays on `<body>`,
 * removed when done).
 *
 * The cart frame (`lib/cart-frame.ts`): while its drawer opens on add, the page around it skips
 * the flight (`window.__commerceCartFrame.owns()`) and the frame flies the picture from the box the
 * page measured (`window.__commerceCartMotionSource`), inside the frame, which then covers the page.
 */
export const CART_MOTION_SCRIPT = `;(function () {
  if (window.__commerceMotionOn || !window.addEventListener) return;
  window.__commerceMotionOn = true;
  var EASE = 'cubic-bezier(.16,0,.1,1)';
  var SPRING = 'cubic-bezier(.34,1.56,.64,1)';
  var BADGE = '[data-cart-count],.cart-count-bubble,a[href$="/cart"] > span.absolute';
  var TOTAL = '[data-cu-total]';
  var TOP = 2147483646;
  function level() { var l = window.__commerceCartMotion; return l === 'off' || l === 'fly' ? l : 'simple'; }
  function still() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function play(el, frames, o) { try { return el && el.animate ? el.animate(frames, o) : null; } catch (e) { return null; } }
  function box(el) { var r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null; return r && r.width && r.height ? r : null; }
  function seen(r) { return r && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth; }
  function layer(r, css) {
    var el = document.createElement('span');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;margin:0;padding:0;pointer-events:none;z-index:' + TOP + ';left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;' + (css || '');
    document.body.appendChild(el);
    return el;
  }
  function gone(el, a) { if (a) a.onfinish = a.oncancel = function () { el.remove(); }; else el.remove(); }
  function clear(c) { return !c || c === 'transparent' || /rgba\\(.*,\\s*0\\)$/.test(c); }

  // ---- What the add came from ----
  function buttonOf(d) {
    var b = d && d.button;
    // \`null\`: the add came from no button here (the cart frame, a theme form with none in focus).
    if (b === null) return null;
    if (!b) { var a = document.activeElement; if (a && a.matches && a.matches('button,[type="submit"],[role="button"]')) b = a; }
    return b && b.isConnected ? b : null;
  }
  function pictureOf(d, b) {
    if (d && d.image && d.image.isConnected) return d.image;
    if (!b) return null;
    var best = null, most = 0;
    for (var at = b.parentElement, i = 0; at && at !== document.body && i < 8 && !best; at = at.parentElement, i++) {
      at.querySelectorAll('img').forEach(function (img) {
        var r = box(img);
        if (!r || r.width < 48 || !seen(r) || !(img.currentSrc || img.src)) return;
        if (r.width * r.height > most) { best = img; most = r.width * r.height; }
      });
    }
    return best;
  }
  // The picture's box and address, for a flight drawn in this document or in the cart frame.
  function source(d) {
    if (d && d.rect && d.src) return { rect: d.rect, src: d.src };
    var img = pictureOf(d, buttonOf(d));
    var r = box(img);
    return r && seen(r) ? { rect: { left: r.left, top: r.top, width: r.width, height: r.height }, src: img.currentSrc || img.src } : null;
  }
  window.__commerceCartMotionSource = source;

  // ---- The button: press, spring, tick ----
  function press(b) {
    var dip = play(b, [{ transform: 'scale(1)' }, { transform: 'scale(.97)' }], { duration: 110, easing: 'ease-out', fill: 'forwards' });
    if (!dip) return;
    dip.onfinish = function () {
      var back = play(b, [{ transform: 'scale(.97)' }, { transform: 'scale(1)' }], { duration: 260, easing: SPRING });
      dip.cancel();
      return back;
    };
  }
  function tick(b) {
    var r = box(b);
    if (!r) return;
    var cs = getComputedStyle(b);
    if (clear(cs.backgroundColor)) return;
    var t = layer(r, 'display:flex;align-items:center;justify-content:center;border-radius:' + cs.borderRadius + ';background:' + cs.backgroundColor + ';color:' + cs.color + ';font-size:' + cs.fontSize);
    t.innerHTML = '<svg viewBox="0 0 24 24" width="1.25em" height="1.25em" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/></svg>';
    play(t, [{ opacity: 0 }, { opacity: 1 }], { duration: 90, easing: 'ease-out' });
    play(t.querySelector('path'), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 280, delay: 60, easing: 'ease-out', fill: 'forwards' });
    gone(t, play(t, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, delay: 900, easing: 'ease-in', fill: 'forwards' }));
  }

  // ---- The flight and where it lands ----
  function land(el, shine) {
    play(el, [{ transform: 'scale(1.04)' }, { transform: 'scale(1)' }], { duration: 140, easing: 'ease-out' });
    var r = box(el);
    if (!shine || !r) return;
    var s = layer(r, 'overflow:hidden;border-radius:' + getComputedStyle(el).borderRadius);
    s.innerHTML = '<span style="position:absolute;top:-50%;left:-60%;width:40%;height:200%;background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.55),rgba(255,255,255,0))"></span>';
    gone(s, play(s.firstChild, [{ transform: 'translateX(0) rotate(25deg)' }, { transform: 'translateX(' + Math.round(r.width * 2.8) + 'px) rotate(25deg)' }], { duration: 420, easing: 'ease-out' }));
  }
  function fly(from, src, to, shine) {
    var t = box(to);
    if (!t || !seen(t)) return;
    var c = layer(from, 'object-fit:contain;border-radius:0.5rem;transform-origin:0 0;will-change:transform');
    var img = document.createElement('img');
    img.alt = '';
    img.src = src;
    img.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;border-radius:inherit';
    c.appendChild(img);
    var s = Math.min(t.width / from.width, t.height / from.height);
    var dx = t.left + (t.width - from.width * s) / 2 - from.left;
    var dy = t.top + (t.height - from.height * s) / 2 - from.top;
    var a = play(c, [
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: 'translate(' + dx * 0.35 + 'px,' + (dy * 0.35 - 10) + 'px) scale(' + (1 + (s - 1) * 0.35) + ')', opacity: 1, offset: 0.35 },
      { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + s + ')', opacity: 0.9 }
    ], { duration: 460, easing: EASE, fill: 'forwards' });
    if (!a) { c.remove(); return; }
    a.onfinish = function () { c.remove(); land(to, shine); };
    a.oncancel = function () { c.remove(); };
  }
  function cartIcon() {
    var found = null;
    document.querySelectorAll('a[href$="/cart"],.header__cart-link,#cart-icon-bubble').forEach(function (a) {
      var r = box(a);
      if (!found && r && seen(r) && r.width < 160 && !a.closest('.cu-drawer')) found = a;
    });
    return found;
  }
  // The new line's picture in the drawer once it has slid in and stopped moving; null after 2.5s.
  function lineThumb(variant, done) {
    var started = Date.now(), last = null;
    (function look() {
      var line = variant ? document.querySelector('[data-cu-line="' + variant.replace(/"/g, '') + '"] [data-cu-thumb]') : null;
      var el = line || document.querySelector('[data-cu-thumb]');
      var r = box(el);
      if (r && last && Math.abs(r.left - last.left) < 0.5 && Math.abs(r.top - last.top) < 0.5) return done(el);
      last = r;
      if (Date.now() - started > 2500) return done(null);
      requestAnimationFrame(look);
    })();
  }
  function drawerOpen() {
    return document.documentElement.classList.contains('cart-drawer-open') || !!document.querySelector('dialog[open] .cu-drawer');
  }

  // ---- Numbers: badge pop and odometer roll ----
  var watching = 0, popped = [];
  function pop(el) {
    if (popped.indexOf(el) >= 0) return;
    popped.push(el);
    setTimeout(function () { popped.splice(popped.indexOf(el), 1); }, 400);
    if (getComputedStyle(el).display === 'inline') el.style.display = 'inline-block';
    play(el, [{ transform: 'scale(.55)' }, { transform: 'scale(1.15)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 360, easing: 'ease-out' });
  }
  function roll(el, old) {
    var r = box(el);
    if (getComputedStyle(el).display === 'inline') el.style.display = 'inline-block';
    if (r && old) {
      var cs = getComputedStyle(el);
      var g = layer(r, 'display:flex;align-items:center;justify-content:' + (cs.textAlign === 'right' ? 'flex-end' : 'center') + ';white-space:nowrap;font:' + cs.font + ';color:' + cs.color + ';background:' + (clear(cs.backgroundColor) ? 'transparent' : cs.backgroundColor) + ';border-radius:' + cs.borderRadius);
      g.textContent = old;
      gone(g, play(g, [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-60%)', opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' }));
    }
    return play(el, [{ transform: 'translateY(60%)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 240, delay: 60, easing: EASE, fill: 'backwards' });
  }
  function changed(el, old) {
    var fly = level() === 'fly';
    if (el.matches(TOTAL)) { if (fly && old !== el.textContent) roll(el, old); return; }
    if (old === el.textContent && old !== null) return;
    if (fly && old) { var a = roll(el, old); if (a) { a.onfinish = function () { pop(el); }; return; } }
    pop(el);
  }
  var watcher = typeof MutationObserver === 'function' ? new MutationObserver(function (list) {
    if (Date.now() > watching) { watcher.disconnect(); return; }
    list.forEach(function (m) {
      var node = m.target.nodeType === 3 ? m.target.parentElement : m.target;
      var el = node && node.closest ? node.closest(BADGE + ',' + TOTAL) : null;
      if (el) {
        var old = m.type === 'characterData' ? m.oldValue : null;
        if (m.type === 'childList') m.removedNodes.forEach(function (n) { if (n.nodeType === 3) old = (old || '') + n.nodeValue; });
        changed(el, old);
        return;
      }
      if (m.type === 'childList') m.addedNodes.forEach(function (n) {
        if (n.nodeType !== 1) return;
        var found = n.matches(BADGE) ? [n] : [].slice.call(n.querySelectorAll(BADGE));
        found.forEach(function (b) { changed(b, null); });
      });
    });
  }) : null;
  function watch() {
    if (!watcher || !document.body) return;
    if (Date.now() > watching) watcher.observe(document.body, { subtree: true, childList: true, characterData: true, characterDataOldValue: true });
    watching = Date.now() + 4000;
  }

  window.addEventListener('commerce:cart-added', function (e) {
    var lv = level();
    if (lv === 'off' || still()) return;
    var d = (e && e.detail) || {};
    var b = buttonOf(d);
    if (b) { press(b); tick(b); }
    watch();
    if (lv !== 'fly') return;
    var from = source(d);
    if (!from) return;
    var frame = window.__commerceCartFrame;
    if (frame && frame.owns && frame.owns()) return;
    // The drawer opens in this event's other listeners: look once they have run.
    setTimeout(function () {
      if (drawerOpen()) lineThumb(d.variantId, function (el) { if (el) fly(from.rect, from.src, el, true); });
      else { var icon = cartIcon(); if (icon) fly(from.rect, from.src, icon, false); }
    }, 0);
  });
})();
`
