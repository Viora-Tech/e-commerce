//! The product page blocks' plain script (in place of the React islands of `BlocksProductProvider`
//! and the buy box parts): each variant's variant-dependent parts are written here ahead (as
//! React would draw them for it) and swapped in when the shopper picks it, so the page needs no
//! React. It binds by the parts' own `data-slot`s and classes inside
//! `[data-slot="blocks-main-product"]`, never by extra hooks, so the HTML stays React's.
//!
//! What it does:
//! - picking a variant: the picker, price, UPI line, stock bar, stock note, buy buttons, trust
//!   tiles and gallery (its order and picture) follow it, `variant:changed` goes out (the sticky
//!   bar follows), and the address gets `?variant=`
//!   (`?variant=` on arrival picks that variant);
//! - the quantity stepper (kept across variants, capped at the new variant's stock);
//! - Add to cart (`POST /theme-actions/cart-add`: the route the page shim sends `/cart/add.js` to, called
//!   straight so an imported shell without the drawer app does not jump to `/cart`), then the ticked Accessories add-ons
//!   (`window.bkExtras`, product_below_script.rs), then the header's cart count from `/cart.js`
//!   and the `commerce:cart-added` event (the cart drawer opens on it);
//! - Buy it now (`POST /theme-actions/buy-now`, then its `href`);
//! - the gallery: arrows, thumbnails, dots, zoom into the lightbox, its arrows, close;
//! - the UPI line's "How?" sheet;
//! - Share (`BlocksPdpShare`): the links get the page's address, Copy link copies it.
//! - Quantity breaks (`product_breaks::SCRIPT`, data `D.qb`): picking a tier sets the stepper,
//!   the button reads "Add N to cart · total" (React's `ProductBuyButtons` with `breakFor`), the
//!   per-item and gift pickers and add-on ticks redraw the cards; while a tier is picked, Add to
//!   cart sends `POST /theme-actions/break-add` and Buy it now `POST /theme-actions/break-buy-now`
//!   (`{dealId, productId, lines, extras}`, as `addBreakAction` / `buyBreakNowAction`), then the
//!   Accessories add-ons as above; a variant change redraws the cards at its prices;
//! - the EMI strip (`product_emi::SCRIPT`, data `D.emi`): each variant's strip is swapped in and the
//!   plain EMI sheet script (`EMI_ISLAND`) runs on it; its Buy with EMI sends the break buy-now
//!   with `pay` while a tier is picked, else `POST /theme-actions/buy-now {id, quantity, pay}`.
//!
//! Not here: the lens's magnifier on hover (the picture zooms in the lightbox instead).

use super::product::{blocks_inside, Pdp};
use super::product_parts as parts;
use crate::pages::render::main_product::load::Loaded;
use serde_json::{json, Value as Json};

/// The parts, in the data's order.
const KINDS: [&str; 10] = [
    "BlocksProductPrice",
    "KitProductUpi",
    "KitProductStock",
    "BlocksStockNote",
    "BlocksBuyButtons",
    "KitProductTrust",
    "BlocksVariantPicker",
    "BlocksProductGallery",
    "KitProductEmi",
    "KitProductPicture",
];

/// The script body for the page's template (no `<script>` tag), or "" when the page has no
/// product section.
pub fn body(items: &[&[Json]], l: &Loaded) -> String {
    let found = blocks_inside(items, &KINDS);
    // Share blocks (`BlocksPdpShare`): their links get the page's address in the browser.
    let shares = !blocks_inside(items, &["BlocksProductShare"]).is_empty();
    let product = &l.input.product;
    if (found.is_empty() && !shares) || product.variants.is_empty() {
        return String::new();
    }
    // The first block of each kind decides that part (two price blocks show the same price).
    let first = |k: &str| found.iter().find(|(kind, _)| *kind == k).map(|(_, p)| p);
    let mut table: Vec<String> = vec![];
    let mut index = |s: String| -> i64 {
        match table.iter().position(|x| *x == s) {
            Some(i) => i as i64,
            None => {
                table.push(s);
                (table.len() - 1) as i64
            }
        }
    };
    let first_pdp = Pdp::first(l);
    let first_at = first_pdp.v.and_then(|f| product.variants.iter().position(|v| std::ptr::eq(v, f))).unwrap_or(0);
    let mut variants = vec![];
    // One gallery per picture order (the first variant with it draws it); the script then moves
    // to the variant's picture.
    let mut galleries: Vec<(Vec<usize>, String)> = vec![];
    if let Some(p) = first("BlocksProductGallery") {
        for v in &product.variants {
            let order = Pdp::with(l, v).order();
            if !galleries.iter().any(|(o, _)| *o == order) {
                let opener = if first_pdp.order() == order { Pdp { l, v: first_pdp.v } } else { Pdp::with(l, v) };
                galleries.push((order, parts::gallery_inner(p, &opener)));
            }
        }
    }
    for v in &product.variants {
        let pdp = Pdp::with(l, v);
        let part = |k: usize| -> Option<String> {
            let p = first(KINDS[k])?;
            match k {
                0 => parts::price_inner(p, &pdp),
                1 => Some(parts::upi_inner(p, &pdp).ok().flatten().unwrap_or_default()),
                2 => parts::stock_inner(p, &pdp),
                3 => parts::note_inner(p, &pdp),
                4 => Some(parts::buy_inner(p, &pdp)),
                5 => Some(parts::trust_inner(p, &pdp)),
                6 => Some(parts::picker_html(product, Some(v))),
                // The plain strip (with the sheet script's hooks), '' without a price.
                8 => l.emi.as_ref().map(|e| v.price_paise.map(|p| super::product_emi::plain(e, p)).unwrap_or_default()),
                9 => super::product_kit::picture_inner(p, &pdp),
                _ => {
                    let order = pdp.order();
                    let _ = p;
                    galleries.iter().find(|(o, _)| *o == order).map(|(_, h)| h.clone())
                }
            }
        };
        let ids: Vec<Json> = (0..KINDS.len()).map(|k| part(k).map(|s| json!(index(s))).unwrap_or(json!(-1))).collect();
        let order = pdp.order();
        variants.push(json!({
            "id": v.id,
            "o": v.option_value_ids,
            "a": v.purchasable,
            "s": pdp.slide(&order),
            "p": ids,
        }));
    }
    // The Quantity breaks cards (where a full Buy buttons block draws them) and the EMI sheet.
    let full_buy = found.iter().any(|(k, p)| *k == "BlocksBuyButtons" && super::html::yes(p, "full"));
    let qb = l.breaks.as_ref().filter(|_| full_buy).and_then(|b| super::product_breaks::client(b, l));
    let emi = l.emi.as_ref().filter(|_| first("KitProductEmi").is_some()).map(super::product_emi::data_json);
    let data = json!({
        "qb": qb,
        "emi": emi,
        "ns": l.input.not_sold_here,
        "launch": l.input.launch.is_some(),
        "s": table,
        "v": variants,
        "f": first_at,
        "id": product.id,
        "share": shares.then(|| json!({ "h": product.handle, "t": product.title })),
        "c": {
            "upi": parts::upi_class(),
            "stock": parts::stock_class(),
            "note": parts::note_class(),
            "trust": parts::trust_class(),
            "emi": super::product_emi::WRAP,
        },
    });
    // `</script>` and friends cannot end the script early.
    let data = data.to_string().replace('<', "\\u003c").replace("\u{2028}", "\\u2028").replace("\u{2029}", "\\u2029");
    let script = SCRIPT.replace("__DATA__", &data).replace("  // __BREAKS__\n", super::product_breaks::SCRIPT).replace("  // __EMI__\n", super::product_emi::SCRIPT);
    // The plain page's EMI sheet script, after ours has given it the box and its data.
    match emi {
        Some(_) => format!("{script}\n{}", crate::pages::render::main_product::seo::EMI_ISLAND),
        None => script,
    }
}

/// The script; `__DATA__` is the variants' data.
pub const SCRIPT: &str = r#"(function () {
  var D = __DATA__;
  var root = document.querySelector('[data-slot="blocks-main-product"]');
  if (!root) return;
  var S = D.s, V = D.v, picked = V[D.f] || null, shown = picked ? picked.p.slice() : [];
  function q(sel, el) { return Array.prototype.slice.call((el || root).querySelectorAll(sel)); }
  function has(a, x) { return a.indexOf(x) >= 0; }
  function exact(sel, cls) { return q(sel).filter(function (e) { return e.className === cls; }); }
  function one(sel) { return root.querySelector(sel); }
  // Where each part goes: 0 price, 1 UPI, 2 stock, 3 stock note, 4 buttons, 5 trust, 6 picker,
  // 7 gallery, 8 EMI strip, 9 Product picture.
  function places(k) {
    if (k === 0) return q('.price').map(function (e) { return e.parentElement; }).filter(function (e) { return !e.closest('.payment-signals'); });
    if (k === 1) return exact('div', D.c.upi);
    if (k === 2) return exact('div', D.c.stock);
    if (k === 3) return exact('p', D.c.note);
    if (k === 4) return q('[data-slot="buy-buttons"]');
    if (k === 5) return exact('div', D.c.trust);
    if (k === 6) return q('[data-slot="variant-picker"]');
    if (k === 8) return exact('div', D.c.emi);
    if (k === 9) return q('div').filter(function (e) { return e.className.indexOf('group/pic ') === 0; });
    return q('[data-slot="product-gallery"]');
  }

  // ---- Gallery ----
  function gallery() { return one('[data-slot="product-gallery"]'); }
  function slideNow() {
    var g = gallery(), s = g ? q('.product-gallery__slide', g) : [];
    for (var i = 0; i < s.length; i++) if (s[i].classList.contains('is-active')) return i;
    return 0;
  }
  function go(n) {
    var g = gallery();
    if (!g) return;
    var slides = q('.product-gallery__slide', g), len = slides.length;
    if (!len) return;
    var from = slideNow();
    n = ((n % len) + len) % len;
    if (n === from) return;
    var main = g.querySelector('.product-gallery__main');
    if (main) main.setAttribute('data-direction', n < from ? 'backward' : 'forward');
    slides.forEach(function (el, i) {
      var on = i === n;
      el.classList.toggle('is-active', on);
      el.classList.toggle('was-active', i === from);
      el.setAttribute('aria-hidden', on ? 'false' : 'true');
      var zoom = el.querySelector('.product-gallery__zoom');
      if (zoom) zoom.tabIndex = on ? 0 : -1;
      var img = el.querySelector('img');
      if (on && img) img.loading = 'eager';
      var video = el.querySelector('video');
      if (!on && video && video.pause) video.pause();
    });
    q('.product-gallery__thumb', g).forEach(function (el, i) {
      el.classList.toggle('is-active', i === n);
      el.setAttribute('aria-current', i === n ? 'true' : 'false');
    });
    q('.product-gallery__dot', g).forEach(function (el, i) { el.classList.toggle('is-active', i === n); });
  }
  var lit = 0;
  // The lightbox picture of a slide: the pictures before it (videos have none).
  function pictureOf(slide) {
    var g = gallery(), s = g ? q('.product-gallery__slide', g) : [], n = 0;
    for (var i = 0; i < slide && i < s.length; i++) if (!s[i].querySelector('video')) n++;
    return n;
  }
  function light(i) {
    var g = gallery(), box = g && g.querySelector('.product-gallery__lightbox');
    var imgs = box ? q('.product-gallery__lightbox-image', box) : [];
    if (!imgs.length) return;
    lit = ((i % imgs.length) + imgs.length) % imgs.length;
    imgs.forEach(function (img, k) {
      var on = k === lit, pic = img.parentElement && img.parentElement.tagName === 'PICTURE' ? img.parentElement : img;
      img.classList.toggle('is-active', on);
      if (on) { img.loading = 'eager'; if (pic.scrollIntoView) pic.scrollIntoView({ block: 'nearest', inline: 'center' }); }
    });
  }
  function zoom(slide) {
    var g = gallery(), box = g && g.querySelector('.product-gallery__lightbox');
    if (!box || !box.showModal) return;
    box.showModal();
    box.classList.add('is-visible');
    light(pictureOf(slide));
  }
  function unzoom(box) { box.classList.remove('is-visible'); if (box.open) box.close(); }

  // ---- Picking a variant ----
  function variantFor(valueId, optionIds) {
    var others = (picked ? picked.o : []).filter(function (id) { return !has(optionIds, id); });
    var want = others.concat([valueId]);
    return V.filter(function (v) { return want.every(function (id) { return has(v.o, id); }); })[0] ||
      V.filter(function (v) { return has(v.o, valueId); })[0];
  }
  // New buttons, keeping the `[data-buy-buttons]` box itself when it stays the same kind (the
  // sticky bar watches that element).
  function swapKeeping(el, html) {
    var old = el.querySelector('[data-buy-buttons]'), t = document.createElement('div');
    t.innerHTML = html;
    var next = t.querySelector('[data-buy-buttons]');
    if (old && next && old.className === next.className) {
      old.innerHTML = next.innerHTML;
      next.parentNode.replaceChild(old, next);
    }
    while (el.firstChild) el.removeChild(el.firstChild);
    while (t.firstChild) el.appendChild(t.firstChild);
  }
  function field() { return one('.quantity-input__field'); }
  function pick(v) {
    if (!v || v === picked) return;
    var qty = field() ? parseInt(field().value, 10) || 1 : 1;
    var focus = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : '';
    picked = v;
    for (var k = 0; k < v.p.length; k++) {
      var at = v.p[k];
      if (at < 0 || at === shown[k]) continue;
      shown[k] = at;
      places(k).forEach(function (el) {
        if (k === 4) return swapKeeping(el, S[at]);
        el.innerHTML = S[at];
        if (k === 1) el.hidden = !S[at];
      });
    }
    go(v.s || 0);
    var input = field();
    if (input && qty > 1) step(input, qty - 1);
    if (qb) qb.variant(v.id);
    if (focus) { var f = document.getElementById(focus); if (f && f.focus) f.focus(); }
    try { document.dispatchEvent(new CustomEvent('variant:changed', { detail: { productId: D.id, variantId: v.id } })); } catch (e) {}
    try {
      var url = new URL(location.href);
      url.searchParams.set('variant', v.id);
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    } catch (e) {}
  }
  var fromUrl = new URLSearchParams(location.search).get('variant');
  if (fromUrl) pick(V.filter(function (v) { return v.id === fromUrl; })[0]);

  // ---- Quantity ----
  function step(input, by) {
    var max = parseInt(input.getAttribute('max') || '', 10);
    var n = Math.max(1, (parseInt(input.value, 10) || 1) + by);
    n = isNaN(max) ? Math.min(n, 99) : Math.min(n, max);
    input.value = String(n);
    var wrap = input.parentElement, btns = wrap ? q('.quantity-input__button', wrap) : [];
    if (btns[0]) btns[0].disabled = n <= 1;
    if (btns[1]) btns[1].disabled = !isNaN(max) && n >= max;
    if (typeof qb !== 'undefined' && qb) qb.buttons();
  }
  function quantity() {
    var input = field(), n = input ? parseInt(input.value, 10) : 1;
    return n > 0 ? Math.min(n, 99) : 1;
  }

  // ---- Buying ----
  function refusal(text) {
    var buy = one('.product-info__buy');
    if (!buy) return;
    var p = buy.querySelector('.buy-buttons__error');
    if (!text) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('p'); p.className = 'buy-buttons__error text-small'; p.setAttribute('role', 'alert'); buy.appendChild(p); }
    p.textContent = text;
  }
  function busy(btn, on) { btn.disabled = on; btn.setAttribute('aria-busy', on ? 'true' : 'false'); }
  function post(url, body) {
    return fetch(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', accept: 'application/json' } });
  }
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
  function add(btn) {
    if (!picked) return;
    refusal(null);
    busy(btn, true);
    var x = window.bkExtras;
    var extras = x && x.list ? x.list(D.id) : [];
    function one(id, n) {
      return post('/theme-actions/cart-add', { items: [{ id: id, quantity: n }] }).then(function (res) {
        if (res.ok) return null;
        return res.json().then(function (b) { return (b && (b.description || b.message)) || ''; }, function () { return ''; });
      }, function () { return ''; });
    }
    var first = qb && qb.active()
      ? qb.add().then(function (b) { return b && b.error ? b.error : null; }, function () { return ''; })
      : one(picked.id, quantity());
    first.then(function (no) {
      if (no !== null) { refusal(no); return; }
      // The ticked add-ons (Accessories) go in after it, one by one.
      var refused = {};
      return extras.reduce(function (chain, e) {
        return chain.then(function () { return one(e.variantId, 1).then(function (n) { if (n !== null) refused[e.productId] = n; }); });
      }, Promise.resolve()).then(function () {
        if (extras.length && x.taken) x.taken(refused);
        count();
        window.dispatchEvent(new Event('commerce:cart-added'));
      });
    }).catch(function () {}).then(function () { busy(btn, false); });
  }
  function buyNow(btn) {
    if (!picked) return;
    refusal(null);
    busy(btn, true);
    (qb && qb.active() ? qb.buy(null) : post('/theme-actions/buy-now', { id: picked.id, quantity: quantity() }).then(function (res) { return res.json(); })).then(function (b) {
      if (b && b.href) { location.href = b.href; return; }
      refusal((b && (b.description || b.error)) || '');
      busy(btn, false);
    }).catch(function () { busy(btn, false); });
  }

  // ---- Quantity breaks and the EMI sheet ----
  // __BREAKS__
  // __EMI__
  // The EMI strip as the plain page draws it (the sheet script's hooks), for the picked variant.
  if (picked && picked.p[8] >= 0) places(8).forEach(function (el) { el.innerHTML = S[picked.p[8]]; });

  // ---- Events ----
  // ---- Share ----
  if (D.share) {
    var shareUrl = location.origin + '/products/' + D.share.h;
    var NETS = {
      whatsapp: function (u, t) { return 'https://wa.me/?text=' + encodeURIComponent(t + ' ' + u); },
      facebook: function (u) { return 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(u); },
      x: function (u, t) { return 'https://x.com/intent/post?url=' + encodeURIComponent(u) + '&text=' + encodeURIComponent(t); },
      telegram: function (u) { return 'https://t.me/share/url?url=' + encodeURIComponent(u); },
    };
    q('[data-slot="share"] a[aria-label]').forEach(function (a) {
      var key = a.getAttribute('aria-label').split(': ').pop();
      if (NETS[key]) a.href = NETS[key](shareUrl, D.share.t);
    });
  }
  root.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.classList) return;
    if (qb && t.closest && qb.change(t)) return;
    if (t.classList.contains('variant-picker__radio')) {
      var set = t.closest('.variant-picker__option');
      var ids = q('.variant-picker__radio', set).map(function (r) { return r.value; });
      pick(variantFor(t.value, ids));
    } else if (t.classList.contains('quantity-input__field')) step(t, 0);
  });
  root.addEventListener('click', function (e) {
    if (e.target && e.target.tagName === 'DIALOG') {
      if (e.target.classList.contains('product-gallery__lightbox')) unzoom(e.target); else e.target.close();
      return;
    }
    var t = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!t || !root.contains(t) || t.disabled) return;
    if (D.share && t.closest('[data-slot="share"]')) {
      if (navigator.clipboard) navigator.clipboard.writeText(shareUrl).catch(function () {});
      t.textContent = 'Link copied';
      return;
    }
    var c = t.classList, g = t.closest('.product-gallery');
    if (c.contains('product-gallery__nav')) go(slideNow() + (c.contains('product-gallery__nav--prev') ? -1 : 1));
    else if (c.contains('product-gallery__thumb') || c.contains('product-gallery__dot')) {
      var list = q(c.contains('product-gallery__thumb') ? '.product-gallery__thumb' : '.product-gallery__dot', g);
      go(list.indexOf(t));
    } else if (c.contains('product-gallery__zoom')) zoom(slideNow());
    else if (c.contains('product-gallery__lightbox-nav')) light(lit + (c.contains('product-gallery__lightbox-nav--prev') ? -1 : 1));
    else if (c.contains('product-gallery__lightbox-close')) unzoom(t.closest('dialog'));
    else if (c.contains('offer-note__button')) {
      var d = t.parentElement && t.parentElement.querySelector('dialog');
      if (d && d.showModal) d.showModal();
    } else if (c.contains('offer-modal__close')) { var dd = t.closest('dialog'); if (dd) dd.close(); }
    else if (c.contains('quantity-input__button')) {
      var input = t.parentElement && t.parentElement.querySelector('.quantity-input__field');
      if (input) step(input, t === t.parentElement.firstElementChild ? -1 : 1);
    } else if (c.contains('buy-buttons__submit')) add(t);
    else if (c.contains('buy-buttons__buy-now')) buyNow(t);
  });
})();
"#;
