(function () {
  var D = __DATA__, S = D.s, C = D.c, doc = document, state = new Map();
  function q(sel, el) { return Array.prototype.slice.call(el.querySelectorAll(sel)); }
  function has(a, x) { return a.indexOf(x) >= 0; }
  // A Product block's root (not one inside another Product) and its data.
  function rootOf(el) {
    var r = el && el.closest ? el.closest('[data-slot="kit-product"][data-block-id]') : null;
    return r && D.k[r.getAttribute('data-block-id')] ? r : null;
  }
  function own(r, sel) { return q(sel, r).filter(function (e) { return e.closest('[data-slot="kit-product"]') === r; }); }
  function st(r) {
    var s = state.get(r);
    if (s) return s;
    var k = D.k[r.getAttribute('data-block-id')], v = k.v[k.f];
    s = { k: k, v: v, n: 1, slide: v ? v.s : 0, busy: false };
    state.set(r, s);
    return s;
  }

  // ---- Gallery ----
  function gallery(r) { return own(r, '[data-slot="product-gallery"]')[0]; }
  function track(g) { return q('div', g).filter(function (e) { return e.className.indexOf(C.track) === 0; })[0]; }
  function setSlide(r, i, scroll) {
    var g = gallery(r), s = st(r);
    if (!g) return;
    var t = track(g), n = t ? t.children.length : 0;
    if (!n) return;
    i = Math.max(0, Math.min(n - 1, i));
    s.slide = i;
    q('button[aria-current]', g).forEach(function (b) {
      var list = Array.prototype.slice.call(b.parentElement.children), at = list.indexOf(b), on = at === i;
      var rail = b.className.indexOf('size-20') >= 0;
      b.className = (rail ? C.rail : C.thumb)[on ? 0 : 1];
      b.setAttribute('aria-current', on ? 'true' : 'false');
    });
    q('[aria-hidden="true"] > span', g).forEach(function (d, k) { if (d.parentElement.parentElement === g) d.className = C.dot[k === i ? 0 : 1]; });
    var arrows = q('button[class*="group-hover/stage"]', g);
    arrows.forEach(function (b, k) { var to = i + (k === 0 ? -1 : 1); b.disabled = to < 0 || to >= n; });
    if (scroll !== false && t) {
      var target = t.children[i];
      t.scrollTo({ left: target.offsetLeft - t.offsetLeft, behavior: scroll === 'now' ? 'auto' : 'smooth' });
    }
  }
  function zoom(r, i) {
    var g = gallery(r), d = g && g.querySelector('dialog'), t = g && track(g);
    if (!d || !d.showModal || !t) return;
    var old = d.querySelector('picture, img:not(button img)');
    if (old) old.remove();
    var pic = t.children[i] && t.children[i].querySelector('picture, img');
    if (pic) {
      var copy = pic.cloneNode(true);
      q('[sizes]', copy).concat(copy.hasAttribute('sizes') ? [copy] : []).forEach(function (e) { e.setAttribute('sizes', '(min-width: 64rem) 100vw, 200vw'); });
      var img = copy.tagName === 'IMG' ? copy : copy.querySelector('img');
      if (img) { img.loading = 'eager'; img.removeAttribute('fetchpriority'); }
      d.appendChild(copy);
    }
    d.showModal();
  }

  // ---- Picking a variant ----
  function variantFor(k, cur, optionId, valueId) {
    var ids = k.opts.map(function (o) {
      if (o.id === optionId) return valueId;
      return o.v.filter(function (x) { return cur && has(cur.o, x); })[0] || '';
    });
    var exact = k.v.filter(function (v) { return ids.every(function (id) { return !id || has(v.o, id); }); })[0];
    if (exact) return exact;
    var any = k.v.filter(function (v) { return has(v.o, valueId); });
    return any.filter(function (v) { return !v.b; })[0] || any[0];
  }
  function places(r, i) {
    if (i === 0) return own(r, '.price').map(function (e) { return e.parentElement; });
    if (i === 1) return own(r, '[data-slot="variant-picker"]');
    if (i === 2) return own(r, '[data-slot="buy-buttons"]');
    if (i === 3) return own(r, '[data-slot="product-gallery"]');
    if (i === 4) return own(r, 'p').filter(function (e) { return e.className === C.note; });
    if (i === 5) return own(r, 'div').filter(function (e) { return e.className.indexOf('group/pic ') === 0; });
    if (i === 6) return own(r, 'div').filter(function (e) { return e.className === C.stock; });
    return own(r, 'div').filter(function (e) { return e.className === C.trust; });
  }
  function pick(r, v) {
    var s = st(r);
    if (!v || v === s.v) return;
    s.v = v;
    for (var i = 0; i < v.p.length; i++) {
      if (v.p[i] < 0) continue;
      places(r, i).forEach(function (el) { el.innerHTML = S[v.p[i]]; });
    }
    if (v.own) s.slide = v.s;
    quantity(r, s.n);
    setSlide(r, s.slide, 'now');
    doc.dispatchEvent(new CustomEvent('variant:changed', { detail: { productId: s.k.pid, variantId: v.id } }));
  }

  // ---- Quantity and Add to cart ----
  function quantity(r, n) {
    var s = st(r), cap = s.v && s.v.cap != null ? s.v.cap : null;
    s.n = Math.max(1, Math.min(cap === null ? 99 : cap, n));
    var box = own(r, '[data-slot="buy-buttons"] fieldset')[0];
    if (!box) return;
    var shown = cap === null ? s.n : Math.min(s.n, cap), b = q('button', box), out = box.querySelector('output');
    if (out) out.textContent = String(shown);
    if (b[0]) b[0].disabled = shown <= 1;
    if (b[1]) b[1].disabled = cap !== null && shown >= cap;
  }
  function addButton(r) { return own(r, '[data-slot="buy-buttons"] > div > button')[0]; }
  function label(btn, text) {
    var last = btn.lastChild;
    if (last && last.nodeType === 3) last.nodeValue = text; else btn.appendChild(doc.createTextNode(text));
  }
  function refusal(r, text) {
    var box = own(r, '[data-slot="buy-buttons"]')[0];
    if (!box) return;
    var p = box.querySelector('p[role="alert"]');
    if (!text) { if (p) p.remove(); return; }
    if (!p) { p = doc.createElement('p'); p.className = C.error; p.setAttribute('role', 'alert'); box.appendChild(p); }
    p.textContent = text;
  }
  function post(url, body) {
    return fetch(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', accept: 'application/json' } });
  }
  function count() {
    fetch('/cart.js', { headers: { accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (c) {
      var n = c && typeof c.item_count === 'number' ? c.item_count : null;
      if (n === null) return;
      doc.querySelectorAll('[data-cart-count]').forEach(function (el) { el.textContent = n > 0 ? String(n) : ''; });
      doc.querySelectorAll('a[href="/cart"] > span.absolute:not([data-cart-count])').forEach(function (el) {
        el.textContent = n > 99 ? '99+' : String(n);
        el.hidden = n <= 0;
      });
    }).catch(function () {});
  }
  var FAILED = 'Could not add it. Try again.';
  function add(r, then) {
    var s = st(r), btn = addButton(r);
    if (!s.v || s.v.b || s.busy) return;
    s.busy = true;
    refusal(r, null);
    var n = s.v.cap != null ? Math.min(s.n, s.v.cap) : s.n;
    if (btn && !then) { btn.disabled = true; label(btn, 'Adding'); }
    post('/theme-actions/cart-add', { items: [{ id: s.v.id, quantity: n }] }).then(function (res) {
      if (res.ok) return null;
      return res.json().then(function (b) { return (b && (b.description || b.message)) || FAILED; }, function () { return FAILED; });
    }, function () { return FAILED; }).then(function (no) {
      s.busy = false;
      if (btn) btn.disabled = false;
      if (no) { refusal(r, no); if (btn && !then) label(btn, s.v.pre && s.k.pre ? s.k.pre : C.add); return; }
      if (then) { location.assign(then); return; }
      if (btn) label(btn, 'Added to cart');
      count();
      window.dispatchEvent(new Event('commerce:cart-added'));
    });
  }

  // ---- Share ----
  var NETS = {
    whatsapp: function (u, t) { return 'https://wa.me/?text=' + encodeURIComponent(t + ' ' + u); },
    facebook: function (u) { return 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(u); },
    x: function (u, t) { return 'https://x.com/intent/post?url=' + encodeURIComponent(u) + '&text=' + encodeURIComponent(t); },
    telegram: function (u) { return 'https://t.me/share/url?url=' + encodeURIComponent(u); },
  };
  function urlOf(r) { return location.origin + '/products/' + st(r).k.h; }
  function boot() {
    q('[data-slot="kit-product"][data-block-id]', doc).forEach(function (r) {
      if (!D.k[r.getAttribute('data-block-id')] || r.hasAttribute('data-kit-on')) return;
      r.setAttribute('data-kit-on', '');
      var k = st(r).k;
      own(r, '[data-slot="share"] a[aria-label]').forEach(function (a) {
        var key = a.getAttribute('aria-label').split(': ').pop();
        if (NETS[key]) a.href = NETS[key](urlOf(r), k.t);
      });
    });
  }

  // ---- Events ----
  doc.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('button') : null;
    if (e.target && e.target.tagName === 'DIALOG' && rootOf(e.target)) { e.target.close(); return; }
    var r = rootOf(t);
    if (!t || !r || t.disabled) return;
    var s = st(r), picker = t.closest('[data-slot="variant-picker"]'), buy = t.closest('[data-slot="buy-buttons"]'), g = t.closest('[data-slot="product-gallery"]');
    if (picker && t.hasAttribute('aria-pressed')) {
      var set = t.closest('fieldset'), at = q('fieldset', picker).indexOf(set), o = s.k.opts[at];
      var buttons = q('button[aria-pressed]', set), value = o && o.v[buttons.indexOf(t)];
      if (o && value) pick(r, variantFor(s.k, s.v, o.id, value));
    } else if (buy && t.closest('fieldset')) {
      var list = q('button', t.closest('fieldset'));
      quantity(r, s.n + (t === list[0] ? -1 : 1));
      var btn = addButton(r);
      if (btn && s.v && !s.v.b && !s.busy) label(btn, s.v.pre && s.k.pre ? s.k.pre : C.add);
    } else if (buy && t === addButton(r)) add(r, null);
    else if (buy && t.parentElement === buy) add(r, '/checkout');
    else if (g) {
      var d = t.closest('dialog');
      if (d) { d.close(); return; }
      if (t.hasAttribute('aria-current')) setSlide(r, Array.prototype.slice.call(t.parentElement.children).indexOf(t));
      else if (t.className.indexOf('group-hover/stage') >= 0) setSlide(r, s.slide + (t.getAttribute('aria-label') === 'Previous picture' ? -1 : 1));
      else if (t.getAttribute('aria-label') === 'Zoom picture') {
        var slide = t.parentElement, tr = slide && slide.parentElement;
        zoom(r, tr ? Array.prototype.slice.call(tr.children).indexOf(slide) : 0);
      }
    } else if (t.closest('[data-slot="share"]')) {
      var u = urlOf(r);
      if (navigator.clipboard) navigator.clipboard.writeText(u).catch(function () {});
      t.textContent = 'Link copied';
    }
  });
  doc.addEventListener('change', function (e) {
    var sel = e.target, r = rootOf(sel);
    if (!r || !sel || sel.tagName !== 'SELECT' || !sel.closest('[data-slot="variant-picker"]')) return;
    var s = st(r), at = q('select', sel.closest('[data-slot="variant-picker"]')).indexOf(sel), o = s.k.opts[at];
    if (o) pick(r, variantFor(s.k, s.v, o.id, sel.value));
  });
  // A swipe on a gallery's row moves its picture.
  doc.addEventListener('scroll', function (e) {
    var t = e.target, r = t && t.nodeType === 1 ? rootOf(t) : null;
    if (!r || typeof t.className !== 'string' || t.className.indexOf(C.track) !== 0 || !t.clientWidth) return;
    var i = Math.round(t.scrollLeft / t.clientWidth);
    if (i !== st(r).slide) setSlide(r, i, false);
  }, true);
  boot();
  doc.addEventListener('commerce:piece-ready', boot);
})();
