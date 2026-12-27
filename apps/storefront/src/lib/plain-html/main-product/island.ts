/**
 * SOURCE OF TRUTH KEYWORDS: plain product island, buy box script
 * WHAT:  The one small script of the plain product buy box (`html.ts`): picking a variant
 *        (swaps the parts the `data-wc-product` JSON carries, re-marks the picker, reorders and
 *        moves the gallery, keeps `?variant=` in the address), the gallery's arrows, thumbnails
 *        and lightbox, the offer panel, the quantity stepper, Add to cart (the theme's own
 *        `/cart/add.js`, which the Liquid shim sends to our cart: a refusal shows under the
 *        buttons) and Buy it now (`/theme-actions/buy-now`, a cart of its own, then checkout).
 *        With Quantity breaks cards (`breaks.ts`) the two buttons buy the picked tier instead, and
 *        each variant pick is announced as `wc:variant` for the cards to follow. `box.wcEmi` lets
 *        the EMI sheet (`emi.ts`) buy what Buy it now would, with the way to pay picked. On a
 *        pre-order variant the theme's sticky bar takes the pre-order label (`pl`), as React's
 *        `useStickyPreorderLabel` does, and gets its own back on another variant.
 * WHY:   The React buy box hydrates a whole component tree for this; these few handlers are all
 *        the plain page needs. Events are delegated from the box, so swapped parts keep working.
 * WHERE: Inlined after the box by `plain-html/render.ts`; the Rust storefront writes the same
 *        bytes (`src/pages/render/main_product/island.rs` includes this string as generated).
 */
export const MAIN_PRODUCT_ISLAND = `(function () {
  var box = document.querySelector('[data-wc-product-box]');
  var dataEl = box && box.querySelector('[data-wc-product]');
  if (!box || !dataEl) return;
  var data;
  try { data = JSON.parse(dataEl.textContent || '{}'); } catch (e) { return; }
  var variants = data.v || [];
  // A drop not out yet (\`l\`): the button counts down every 30 s as React's does
  // (\`formatCountdown\`), and the page reloads at launch to sell.
  var launchAt = data.l ? Date.parse(data.l) : 0;
  function launching() { return launchAt > Date.now(); }
  if (launchAt) {
    setInterval(function () {
      var ms = launchAt - Date.now();
      if (ms <= 0) { location.reload(); return; }
      var t = Math.floor(ms / 1000), d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60);
      var text = ${JSON.stringify('Launching in ')} + (d > 0 ? d + 'd ' + h + 'h' : h > 0 ? h + 'h ' + m + 'm' : m + 'm');
      box.querySelectorAll('[data-wc-add] .btn__label').forEach(function (el) { el.textContent = text; });
    }, 30000);
  }
  var parts = {};
  box.querySelectorAll('.wc-part[data-wc-part]').forEach(function (el) {
    parts[el.getAttribute('data-wc-part')] = el.innerHTML;
  });
  var current = variants.filter(function (v) { return Object.keys(v.p).length === 0; })[0] || variants[0];
  var picked = current;
  // The theme's sticky bar says "Add to cart": on a pre-order variant it says the pre-order label.
  var bars = data.pl ? q('[data-sticky-atc-label]', document) : [];
  var barsBefore = bars.map(function (b) { return b.getAttribute('data-add-label'); });
  var stickyOn = false;
  function sticky(v) {
    var on = Boolean(v && v.po);
    if (on === stickyOn) return;
    stickyOn = on;
    bars.forEach(function (bar, i) {
      var label = on ? data.pl : barsBefore[i];
      if (label === null) return;
      bar.setAttribute('data-add-label', label);
      bar.textContent = label;
    });
  }
  var galleryEl = box.querySelector('.product-layout__gallery');
  var baseSlides = null;
  var slide = 0;

  function has(list, id) { return list.indexOf(id) !== -1; }
  function q(sel, root) { return Array.prototype.slice.call((root || box).querySelectorAll(sel)); }

  // ---- Gallery ----
  function go(i) {
    var slides = q('.product-gallery__slide');
    if (!slides.length) return;
    slide = (i + slides.length) % slides.length;
    slides.forEach(function (el, n) {
      var on = n === slide;
      el.classList.toggle('is-active', on);
      el.setAttribute('aria-hidden', on ? 'false' : 'true');
      var zoom = el.querySelector('.product-gallery__zoom');
      if (zoom) zoom.setAttribute('tabindex', on ? '0' : '-1');
      if (on) { var img = el.querySelector('img'); if (img) img.loading = 'eager'; }
    });
    q('.product-gallery__thumb').forEach(function (el, n) {
      el.classList.toggle('is-active', n === slide);
      el.setAttribute('aria-current', n === slide ? 'true' : 'false');
    });
    q('.product-gallery__dot').forEach(function (el, n) { el.classList.toggle('is-active', n === slide); });
  }
  function reorder(order) {
    if (!galleryEl) return;
    var lists = ['.product-gallery__main', '.product-gallery__thumbs', '.product-gallery__dots', '.product-gallery__lightbox-stage'];
    if (!baseSlides) baseSlides = lists.map(function (sel) { var l = galleryEl.querySelector(sel); return l ? Array.prototype.slice.call(l.children) : []; });
    lists.forEach(function (sel, n) {
      var list = galleryEl.querySelector(sel);
      if (!list) return;
      var kids = baseSlides[n];
      var ord = order || baseSlides[0].map(function (_, i) { return i; });
      // The lightbox holds the pictures only: slide positions map to picture positions.
      if (n === 3) {
        var at = -1;
        var pic = baseSlides[0].map(function (k) { return k.querySelector('video') ? -1 : ++at; });
        ord = ord.map(function (i) { return pic[i]; }).filter(function (i) { return i >= 0; });
      }
      ord.forEach(function (i, pos) {
        var kid = kids[i];
        if (!kid) return;
        list.appendChild(kid);
        ['data-wc-zoom', 'data-wc-slide'].forEach(function (a) { if (kid.hasAttribute(a)) kid.setAttribute(a, String(pos)); });
        var zoom = kid.querySelector('[data-wc-zoom]');
        if (zoom) zoom.setAttribute('data-wc-zoom', String(pos));
      });
    });
  }
  function lightbox() { return box.querySelector('.product-gallery__lightbox'); }
  // The lightbox picture for a slide position: the pictures before it (videos have none).
  function pictureAt(pos) {
    var main = box.querySelector('.product-gallery__main');
    var n = 0;
    for (var k = 0; main && k < pos && k < main.children.length; k++) if (!main.children[k].querySelector('video')) n++;
    return n;
  }
  function lightboxTo(i) {
    var lb = lightbox();
    var imgs = lb ? q('.product-gallery__lightbox-image', lb) : [];
    var img = imgs[(i + imgs.length) % (imgs.length || 1)];
    if (img) { img.loading = 'eager'; img.scrollIntoView({ block: 'nearest', inline: 'center' }); }
    return (i + imgs.length) % (imgs.length || 1);
  }
  var lbAt = 0;

  // ---- Picking a variant ----
  function unavailable(optionIds, selected, valueId) {
    var others = selected.filter(function (id) { return !has(optionIds, id); });
    return !variants.some(function (v) {
      return v.a && has(v.o, valueId) && others.every(function (id) { return has(v.o, id); });
    });
  }
  function variantFor(valueId, optionIds) {
    var others = (picked ? picked.o : []).filter(function (id) { return !has(optionIds, id); });
    var want = others.concat([valueId]);
    return variants.filter(function (v) { return want.every(function (id) { return has(v.o, id); }); })[0] ||
      variants.filter(function (v) { return has(v.o, valueId); })[0];
  }
  function markPicker() {
    var selected = picked ? picked.o : [];
    q('.variant-picker__option').forEach(function (set) {
      var radios = q('.variant-picker__radio', set);
      var ids = radios.map(function (r) { return r.value; });
      var value = set.querySelector('.variant-picker__option-value');
      radios.forEach(function (r) {
        r.checked = has(selected, r.value);
        var label = set.querySelector('label[for="' + r.id + '"]');
        if (!label) return;
        var name = label.querySelector('span:not(.variant-picker__swatch-circle)');
        if (r.checked && value && name) value.textContent = name.textContent;
        var off = unavailable(ids, selected, r.value);
        label.classList.toggle('is-unavailable', off);
        var note = q('span', label).filter(function (s) { return /^ — /.test(s.textContent || ''); })[0];
        if (off && !note) {
          var s = document.createElement('span');
          s.className = 'visually-hidden';
          s.textContent = ' — ' + ${JSON.stringify('Sold out')};
          label.appendChild(s);
        } else if (!off && note) note.remove();
      });
    });
  }
  function pick(v) {
    if (!v) return;
    picked = v;
    var html = v === current ? {} : v.p;
    Object.keys(parts).forEach(function (k) {
      var el = box.querySelector('.wc-part[data-wc-part="' + k + '"]');
      var next = Object.prototype.hasOwnProperty.call(html, k) ? html[k] : parts[k];
      if (el && el.innerHTML !== next) el.innerHTML = next;
    });
    markPicker();
    sticky(v);
    reorder(v.g || null);
    go(v.s || 0);
    try { box.dispatchEvent(new CustomEvent('wc:variant', { detail: v.id })); } catch (e) {}
    try {
      var url = new URL(location.href);
      url.searchParams.set('variant', v.id);
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    } catch (e) {}
  }
  sticky(current);
  var fromUrl = new URLSearchParams(location.search).get('variant');
  if (fromUrl) pick(variants.filter(function (v) { return v.id === fromUrl; })[0]);

  // ---- Buying ----
  function quantity() {
    var input = box.querySelector('.quantity-input__field');
    var n = input ? parseInt(input.value, 10) : 1;
    return n > 0 ? Math.min(n, 99) : 1;
  }
  function refusal(text) {
    var buy = box.querySelector('.product-info__buy');
    if (!buy) return;
    var p = buy.querySelector('.buy-buttons__error');
    if (!text) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('p'); p.className = 'buy-buttons__error text-small'; p.setAttribute('role', 'alert'); buy.appendChild(p); }
    p.textContent = text;
  }
  function busy(btn, on) { btn.disabled = on; btn.setAttribute('aria-busy', on ? 'true' : 'false'); }
  function add(btn) {
    if (!picked) return;
    refusal(null);
    if (box.wcBreak && box.wcBreak.active()) return box.wcBreak.add(refusal, busy, btn);
    busy(btn, true);
    fetch('/cart/add.js', {
      method: 'POST',
      body: JSON.stringify({ items: [{ id: picked.id, quantity: quantity() }] }),
      headers: { 'content-type': 'application/json', accept: 'application/json' }
    }).then(function (res) {
      if (res.ok) return;
      return res.json().then(function (b) { refusal((b && (b.description || b.message)) || ''); }, function () {});
    }).catch(function () {}).then(function () { busy(btn, false); });
  }
  function buyNow(btn) {
    if (!picked) return;
    refusal(null);
    if (box.wcBreak && box.wcBreak.active()) return box.wcBreak.buyNow(refusal, busy, btn);
    busy(btn, true);
    fetch('/theme-actions/buy-now', {
      method: 'POST',
      body: JSON.stringify({ id: picked.id, quantity: quantity() }),
      headers: { 'content-type': 'application/json', accept: 'application/json' }
    }).then(function (res) { return res.json(); }).then(function (b) {
      if (b && b.href) { location.href = b.href; return; }
      refusal((b && (b.description || b.error)) || '');
      busy(btn, false);
    }).catch(function () { busy(btn, false); });
  }

  // The EMI sheet's "Buy with EMI" (\`emi.ts\`): what Buy it now buys, checked out with that way to pay.
  // Off as \`emiBuyBlock\` says: outside the market's catalog (the box's not-sold-here note), not
  // out yet, sold out.
  box.wcEmi = {
    blocked: function () {
      if (box.querySelector('.product-notify[data-buy-buttons]:not(.product-notify--sold-out)')) return ${JSON.stringify('Not available in your country')};
      return launching() ? ${JSON.stringify('Not out yet')} : picked && !picked.a ? 'Sold out' : null;
    },
    buy: function (pay) {
      if (box.wcBreak && box.wcBreak.active()) return box.wcBreak.buyWith(pay);
      return fetch('/theme-actions/buy-now', {
        method: 'POST',
        body: JSON.stringify({ id: picked.id, quantity: quantity(), pay: pay }),
        headers: { 'content-type': 'application/json', accept: 'application/json' }
      }).then(function (res) { return res.json(); });
    }
  };
  box.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('variant-picker__radio')) {
      var set = t.closest('.variant-picker__option');
      var ids = q('.variant-picker__radio', set).map(function (r) { return r.value; });
      pick(variantFor(t.value, ids));
    }
    if (t && t.classList && t.classList.contains('quantity-input__field')) step(t, 0);
  });
  function step(input, by) {
    var max = parseInt(input.getAttribute('max') || '', 10);
    var n = (parseInt(input.value, 10) || 1) + by;
    n = Math.max(1, isNaN(max) ? Math.min(n, 99) : Math.min(n, max));
    input.value = String(n);
    var wrap = input.closest('[data-wc-quantity]');
    var btns = wrap ? q('[data-wc-step-qty]', wrap) : [];
    btns.forEach(function (b) {
      var up = b.getAttribute('data-wc-step-qty') === '1';
      b.disabled = up ? !isNaN(max) && n >= max : n <= 1;
    });
  }
  box.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('button, a') : null;
    if (!t || !box.contains(t)) return;
    var a = function (name) { return t.getAttribute(name); };
    if (a('data-wc-slide') !== null) go(+a('data-wc-slide'));
    else if (a('data-wc-step') !== null) go(slide + +a('data-wc-step'));
    else if (a('data-wc-zoom') !== null) {
      var lb = lightbox();
      if (lb && lb.showModal) { lb.showModal(); lbAt = lightboxTo(pictureAt(+a('data-wc-zoom'))); }
    } else if (a('data-wc-lightbox-step') !== null) lbAt = lightboxTo(lbAt + +a('data-wc-lightbox-step'));
    else if (t.hasAttribute('data-wc-lightbox-close')) { var l = lightbox(); if (l) l.close(); }
    else if (t.hasAttribute('data-wc-dialog-open')) {
      var d = t.parentElement && t.parentElement.querySelector('dialog');
      if (d && d.showModal) d.showModal();
    } else if (t.hasAttribute('data-wc-dialog-close')) { var dd = t.closest('dialog'); if (dd) dd.close(); }
    else if (a('data-wc-step-qty') !== null) {
      var input = t.parentElement && t.parentElement.querySelector('.quantity-input__field');
      if (input) step(input, +a('data-wc-step-qty'));
    } else if (t.hasAttribute('data-wc-add')) add(t);
    else if (t.hasAttribute('data-wc-buy-now')) buyNow(t);
  });
  // A click on the dark area around a dialog's panel closes it.
  box.addEventListener('click', function (e) {
    if (e.target && e.target.tagName === 'DIALOG') e.target.close();
  });
})();`
