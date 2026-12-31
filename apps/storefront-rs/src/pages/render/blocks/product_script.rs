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
//!   and the `commerce:cart-added` event with the button and variant (the shim's cart frame
//!   opens the Cart drawer app's drawer on it; with none the shopper stays on the page, the
//!   shim's `cartStay`; the add-to-cart animation plays from the button). At the press, before
//!   the request, `commerce:cart-adding` goes out with the line (as React's `addingLine`): the
//!   product's and variant's names from the data (`t`, `h`, each variant's `n`), the picture and
//!   price as the page shows them, read from its markup as the card's Quick add does
//!   (`card_script.rs`), so the drawer opens at once; a refusal sends `commerce:cart-add-failed`
//!   (the drawer drops the line);
//! - Buy it now (`POST /theme-actions/buy-now`, then its `href`);
//! - the gallery: arrows, thumbnails, dots, zoom into the lightbox, its arrows, close;
//! - the UPI line's "How?" sheet;
//! - Share (`BlocksPdpShare`): the links get the page's address, Copy link copies it.
//! - Back in stock (data `D.nt`, `main_product/notify.rs`): a sold-out variant's Notify me button
//!   opens its pop-up; the form checks the address, then `POST /theme-actions/island-notify`
//!   (`{variantId, email}`, `notifyMeAction`) and shows the thank-you lines or the error.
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
//! - the other looks, drawn as inside a Product block: the swipe-row gallery (its row, dots,
//!   thumbnails or rail, arrows, zoom), the button, dropdown and swatch pickers (their own match,
//!   `variantOf`), and the compact buttons (stepper, Add to cart with "Adding" / "Added to cart",
//!   Buy it now; no add-ons, as React's compact buttons add only the item).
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
        let lit = super::html::yes(p, "lit");
        for v in &product.variants {
            let order = Pdp::with(l, v).order();
            if !galleries.iter().any(|(o, _)| *o == order) {
                let opener = if first_pdp.order() == order { Pdp { l, v: first_pdp.v } } else { Pdp::with(l, v) };
                // The swipe-row looks: their inside, '' where a product has no pictures.
                let inside = if lit { parts::gallery_inner(p, &opener) } else { super::product_kit::gallery_inside(p, &opener).unwrap_or_default() };
                galleries.push((order, inside));
            }
        }
    }
    let soft = first("BlocksVariantPicker").is_some_and(|p| super::html::s(p, "look") == Some("soft"));
    let compact = first("BlocksBuyButtons").is_some_and(|p| !super::html::yes(p, "full"));
    for v in &product.variants {
        let pdp = Pdp::with(l, v);
        let part = |k: usize| -> Option<String> {
            let p = first(KINDS[k])?;
            match k {
                0 => parts::price_inner(p, &pdp),
                1 => Some(parts::upi_inner(p, &pdp).ok().flatten().unwrap_or_default()),
                2 => parts::stock_inner(p, &pdp),
                3 => parts::note_inner(p, &pdp),
                4 if compact => Some(super::product_kit::buy_inner(p, &pdp)),
                4 => Some(parts::buy_inner(p, &pdp)),
                5 => Some(parts::trust_inner(p, &pdp)),
                6 if soft => Some(parts::picker_html(product, Some(v))),
                6 => Some(super::product_kit::picker_inner(p, &pdp)),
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
        let (cap, blocked, pre) = super::product_kit::variant_facts(&pdp);
        variants.push(json!({
            "id": v.id,
            "o": v.option_value_ids,
            "a": v.purchasable,
            "s": pdp.slide(&order),
            "p": ids,
            "cap": cap,
            "b": blocked,
            "pre": pre,
            // The variant's name for the drawer's line, only when the product has several.
            "n": (product.variants.len() > 1).then(|| v.title.clone()),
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
        // The line an add announces at the press (`adding` in the script).
        "t": product.title,
        "h": product.handle,
        "share": shares.then(|| json!({ "h": product.handle, "t": product.title })),
        // Back in stock's sign-up words (`notify.rs`), where its campaign shows.
        "nt": l.notify.as_ref().map(crate::pages::render::main_product::notify::client_words),
        // The button and dropdown pickers' options (their value ids in order), the pre-order
        // button's words, and the swipe-row gallery's and compact buttons' classes.
        "opts": product.options.iter().filter(|o| !o.values.is_empty()).map(|o| json!({ "id": o.id, "v": o.values.iter().map(|x| x.id.clone()).collect::<Vec<_>>() })).collect::<Vec<_>>(),
        "pre": l.input.preorder.as_ref().map(|p| p.button_label.clone()).filter(|b| !b.is_empty()),
        "k": super::product_kit::script_classes(),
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
    let script = SCRIPT.replace("__DATA__", &data).replace("  // __BREAKS__\n", super::product_breaks::SCRIPT).replace("  // __EMI__\n", super::product_emi::SCRIPT).replace("  // __COUNT__\n", CART_COUNT);
    // The plain page's EMI sheet script, after ours has given it the box and its data.
    match emi {
        Some(_) => format!("{script}\n{}", crate::pages::render::main_product::seo::EMI_ISLAND),
        None => script,
    }
}

/// The script; `__DATA__` is the variants' data.
/// `post` and `count` (the header's cart count from `/cart.js`), shared with the card's Quick add
/// (`card_script.rs`).
pub const CART_COUNT: &str = r#"  function post(url, body) {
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
"#;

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

  // ---- The swipe-row gallery (not lit; `BlocksPdpGallery`) ----
  var K = D.k, kAt = picked ? picked.s || 0 : 0;
  function ktrack(g) { return q('div', g).filter(function (e) { return e.className.indexOf(K.track) === 0; })[0]; }
  function kslide(i, scroll) {
    var g = gallery(), t = g && ktrack(g), n = t ? t.children.length : 0;
    if (!n) return;
    i = Math.max(0, Math.min(n - 1, i));
    kAt = i;
    q('button[aria-current]', g).forEach(function (b) {
      var list = Array.prototype.slice.call(b.parentElement.children), on = list.indexOf(b) === i;
      b.className = (b.className.indexOf('size-20') >= 0 ? K.rail : K.thumb)[on ? 0 : 1];
      b.setAttribute('aria-current', on ? 'true' : 'false');
    });
    q('[aria-hidden="true"] > span', g).forEach(function (d, k) { if (d.parentElement.parentElement === g) d.className = K.dot[k === i ? 0 : 1]; });
    q('button[class*="group-hover/stage"]', g).forEach(function (b, k) { var to = i + (k === 0 ? -1 : 1); b.disabled = to < 0 || to >= n; });
    if (scroll !== false) {
      var target = t.children[i];
      if (t.scrollTo) t.scrollTo({ left: target.offsetLeft - t.offsetLeft, behavior: scroll === 'now' ? 'auto' : 'smooth' });
    }
  }
  function kzoom(i) {
    var g = gallery(), d = g && g.querySelector('dialog'), t = g && ktrack(g);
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

  // ---- The compact buttons (`BlocksPdpBuy` without `full`) ----
  var kn = 1, kState = 'idle', kBusy = false;
  function kbox() { var b = one('[data-slot="buy-buttons"]'); return b && !b.querySelector('[data-buy-buttons]') ? b : null; }
  function kadd() { var b = kbox(); return b ? b.querySelector(':scope > div > button') : null; }
  function klabel(btn, text) {
    var last = btn.lastChild;
    if (last && last.nodeType === 3) last.nodeValue = text; else btn.appendChild(document.createTextNode(text));
  }
  function kidle() { return picked && picked.pre && D.pre ? D.pre : K.add; }
  function kcount(n) {
    var cap = picked && picked.cap != null ? picked.cap : null;
    kn = Math.max(1, Math.min(cap === null ? 99 : cap, n));
    var box = kbox(), f = box && box.querySelector('fieldset');
    if (!f) return;
    var b = q('button', f), out = f.querySelector('output');
    if (out) out.textContent = String(kn);
    if (b[0]) b[0].disabled = kn <= 1;
    if (b[1]) b[1].disabled = cap !== null && kn >= cap;
  }
  function krefusal(text) {
    var box = kbox();
    if (!box) return;
    var p = box.querySelector('p[role="alert"]');
    if (!text) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('p'); p.className = K.error; p.setAttribute('role', 'alert'); box.appendChild(p); }
    p.textContent = text;
  }
  var FAILED = 'Could not add it. Try again.';
  function kput(btn) {
    if (!picked || picked.b || kBusy) return;
    kBusy = true;
    krefusal(null);
    btn.disabled = true;
    klabel(btn, 'Adding');
    var id = picked.id;
    window.dispatchEvent(new CustomEvent('commerce:cart-adding', { detail: adding(kn, false) }));
    post('/theme-actions/cart-add', { items: [{ id: id, quantity: kn }] }).then(function (res) {
      if (res.ok) return null;
      return res.json().then(function (b) { return (b && (b.description || b.message)) || FAILED; }, function () { return FAILED; });
    }, function () { return FAILED; }).then(function (no) {
      kBusy = false;
      btn.disabled = false;
      if (no) {
        kState = 'failed';
        krefusal(no);
        klabel(btn, kidle());
        window.dispatchEvent(new CustomEvent('commerce:cart-add-failed', { detail: { variantId: id, error: no } }));
        return;
      }
      kState = 'added';
      klabel(btn, 'Added to cart');
      count();
      window.dispatchEvent(new CustomEvent('commerce:cart-added', { detail: { button: btn, variantId: picked && picked.id } }));
    });
  }
  function kbuy(btn) {
    if (!picked || kBusy) return;
    kBusy = true;
    krefusal(null);
    var add = kadd();
    btn.disabled = true;
    if (add) add.disabled = true;
    post('/theme-actions/buy-now', { id: picked.id, quantity: kn }).then(function (res) { return res.json(); }).then(function (b) {
      if (b && b.href) { location.assign(b.href); return; }
      krefusal((b && (b.description || b.error)) || FAILED);
    }, function () { krefusal(FAILED); }).then(function () {
      kBusy = false;
      btn.disabled = false;
      if (add && picked && !picked.b) add.disabled = false;
    });
  }

  // ---- Picking a variant ----
  // The button and dropdown pickers' match (`variantFor` in blocks-pdp-variant-match.ts).
  function variantOf(optionId, valueId) {
    var ids = D.opts.map(function (o) {
      if (o.id === optionId) return valueId;
      return o.v.filter(function (x) { return picked && has(picked.o, x); })[0] || '';
    });
    var exactly = V.filter(function (v) { return ids.every(function (id) { return !id || has(v.o, id); }); })[0];
    if (exactly) return exactly;
    var any = V.filter(function (v) { return has(v.o, valueId); });
    return any.filter(function (v) { return !v.b; })[0] || any[0];
  }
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
    kslide(v.s || 0, 'now');
    kcount(kn);
    var kb = kadd();
    if (kb && kState === 'added' && !v.b) klabel(kb, 'Added to cart');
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
  // __COUNT__
  // The line an add announces at the press (`commerce:cart-adding`, React's `addingLine`): the
  // names from the data, the picture and price as the page shows the picked variant. A picked
  // quantity break's count and total come from its button ("Add 2 to cart" and its total); a price
  // for more than one item is left to the cart's answer (the page writes only the unit price).
  function adding(n, breaks) {
    var g = gallery(), t = g && ktrack(g), img = null, price = null;
    if (t) { var s = t.children[kAt]; img = s && s.querySelector('img'); }
    else if (g) img = g.querySelector('.product-gallery__slide.is-active img');
    img = img || (g && g.querySelector('img')) || root.querySelector('img');
    var label = breaks && qb && qb.active() ? one('.buy-buttons__submit .btn__label') : null;
    var deal = label && /^Add (\d+) to cart \u00b7 (.+)$/.exec(label.textContent || '');
    if (deal) { n = Number(deal[1]); price = deal[2]; }
    else if (n === 1) {
      var cur = q('.price__current').filter(function (e) { return !e.closest('.payment-signals'); })[0];
      price = cur ? (cur.textContent || '').trim() || null : null;
    }
    return {
      variantId: picked.id,
      title: D.t || '',
      variantTitle: picked.n || null,
      imageUrl: img ? img.currentSrc || img.src || null : null,
      handle: D.h || null,
      quantity: n,
      linePaise: null,
      priceText: price
    };
  }
  function add(btn) {
    if (!picked) return;
    refusal(null);
    busy(btn, true);
    var id = picked.id;
    window.dispatchEvent(new CustomEvent('commerce:cart-adding', { detail: adding(quantity(), true) }));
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
      if (no !== null) {
        refusal(no);
        window.dispatchEvent(new CustomEvent('commerce:cart-add-failed', { detail: { variantId: id, error: no } }));
        return;
      }
      // The ticked add-ons (Accessories) go in after it, one by one.
      var refused = {};
      return extras.reduce(function (chain, e) {
        return chain.then(function () { return one(e.variantId, 1).then(function (n) { if (n !== null) refused[e.productId] = n; }); });
      }, Promise.resolve()).then(function () {
        if (extras.length && x.taken) x.taken(refused);
        count();
        window.dispatchEvent(new CustomEvent('commerce:cart-added', { detail: { button: btn, variantId: picked && picked.id } }));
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
    if (t.tagName === 'SELECT' && t.closest('[data-slot="variant-picker"]')) {
      var o = D.opts[q('select', t.closest('[data-slot="variant-picker"]')).indexOf(t)];
      if (o) pick(variantOf(o.id, t.value));
    } else if (t.classList.contains('variant-picker__radio')) {
      var set = t.closest('.variant-picker__option');
      var ids = q('.variant-picker__radio', set).map(function (r) { return r.value; });
      pick(variantFor(t.value, ids));
    } else if (t.classList.contains('quantity-input__field')) step(t, 0);
  });
  root.addEventListener('click', function (e) {
    if (e.target && e.target.tagName === 'DIALOG') {
      // Back in stock's pop-up closes only by its button or Escape, as React's does.
      if (e.target.closest('.product-notify')) return;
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
    var picker = t.closest('[data-slot="variant-picker"]'), kb = kbox(), sw = t.closest('[data-slot="product-gallery"]');
    if (picker && t.hasAttribute('aria-pressed')) {
      var set = t.closest('fieldset'), o = D.opts[q('fieldset', picker).indexOf(set)];
      var value = o && o.v[q('button[aria-pressed]', set).indexOf(t)];
      if (value) pick(variantOf(o.id, value));
      return;
    }
    if (kb && kb.contains(t)) {
      var f = t.closest('fieldset');
      if (f) {
        kcount(kn + (t === q('button', f)[0] ? -1 : 1));
        kState = 'idle';
        var ab = kadd();
        if (ab && picked && !picked.b && !kBusy) klabel(ab, kidle());
      } else if (t === kadd()) kput(t);
      else if (t.parentElement === kb) kbuy(t);
      return;
    }
    if (sw && ktrack(sw)) {
      var d = t.closest('dialog');
      if (d) { d.close(); return; }
      if (t.hasAttribute('aria-current')) kslide(Array.prototype.slice.call(t.parentElement.children).indexOf(t));
      else if (t.className.indexOf('group-hover/stage') >= 0) kslide(kAt + (t.getAttribute('aria-label') === 'Previous picture' ? -1 : 1));
      else if (t.getAttribute('aria-label') === 'Zoom picture') {
        var slide = t.parentElement, tr = slide && slide.parentElement;
        kzoom(tr ? Array.prototype.slice.call(tr.children).indexOf(slide) : 0);
      }
      return;
    }
    var c = t.classList, g = t.closest('.product-gallery');
    if (t.getAttribute('aria-haspopup') === 'dialog' && t.closest('.product-notify')) {
      var nd = t.nextElementSibling;
      if (nd && nd.tagName === 'DIALOG' && nd.showModal) nd.showModal();
    } else if (c.contains('product-gallery__nav')) go(slideNow() + (c.contains('product-gallery__nav--prev') ? -1 : 1));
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
  // Back in stock's sign-up (`NotifyMeFields`): the address checked as Essential does, then
  // `notifyMeAction` through `/theme-actions/island-notify`; done swaps in the thank-you lines.
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function nline(popup, text) {
    var p = document.createElement('p');
    p.className = popup ? 'm-0 text-sm text-red-500' : 'product-notify__error';
    p.setAttribute('role', 'alert');
    p.textContent = text;
    return p;
  }
  root.addEventListener('submit', function (e) {
    var form = e.target, N = D.nt;
    if (!N || !form || !form.closest || !form.closest('.product-notify')) return;
    e.preventDefault();
    var popup = form.className.indexOf('product-notify__form') < 0;
    var input = form.querySelector('input[name="email"]'), button = form.querySelector('button[type="submit"]');
    if (!input || !button || button.disabled) return;
    var field = input.parentElement, bad = field.querySelector('p[role="alert"]'), email = input.value;
    if (!EMAIL.test(email.trim())) {
      input.setAttribute('aria-invalid', 'true');
      if (!bad) field.appendChild(nline(popup, N.e));
      return;
    }
    input.removeAttribute('aria-invalid');
    if (bad) bad.remove();
    var label = button.querySelector('span'), idle = label ? label.textContent : '';
    button.disabled = true;
    if (label) label.textContent = N.s;
    post('/theme-actions/island-notify', { variantId: input.id.replace('notify-me-email-', ''), email: email })
      .then(function (r) { return r.json(); })
      .then(function (s) { return s || {}; }, function () { return { status: 'error', error: 'unknown' }; })
      .then(function (s) {
        button.disabled = false;
        if (label) label.textContent = idle;
        var last = form.lastElementChild;
        if (last && last.tagName === 'P' && last.getAttribute('role') === 'alert') last.remove();
        if (s.status !== 'done') {
          form.appendChild(nline(popup, typeof s.error === 'string' && s.error.indexOf('rate_limited') === 0 ? N.r : N.g));
          return;
        }
        var done = document.createElement('div');
        done.className = popup ? 'grid gap-1' : 'product-notify__success grid gap-1';
        done.setAttribute('role', 'status');
        done.setAttribute('data-done', '');
        [['m-0 text-xl font-medium', N.h], ['m-0 font-normal', N.m]].forEach(function (x) {
          var p = document.createElement('p');
          p.className = x[0];
          p.textContent = x[1];
          done.appendChild(p);
        });
        form.parentNode.replaceChild(done, form);
      });
  });
  // A swipe on the swipe-row gallery moves its picture (dots, thumbnails, arrows).
  root.addEventListener('scroll', function (e) {
    var t = e.target;
    if (!t || t.nodeType !== 1 || typeof t.className !== 'string' || t.className.indexOf(K.track) !== 0 || !t.clientWidth) return;
    var i = Math.round(t.scrollLeft / t.clientWidth);
    if (i !== kAt) kslide(i, false);
  }, true);
})();
"#;
