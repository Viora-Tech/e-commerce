//! The product page's lower blocks' script (`product_below::script_body` fills `__DATA__`):
//! plain JS bound by structure, `node --check`ed.
pub const SCRIPT: &str = r##"(function () {
  var D = __DATA__;
  var doc = document;
  function all(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }
  function swap(el, from, to) {
    from.split(' ').forEach(function (c) { if (c) el.classList.remove(c); });
    to.split(' ').forEach(function (c) { if (c) el.classList.add(c); });
  }

  // ---- Tabs (kit-tabs-controls.tsx, kit-tab-row.tsx) ----
  var LOOKS = {
    pills: ['border-0! bg-(--primary)! text-(--primary-foreground)!', 'border-0! bg-(--muted)! text-(--foreground)!'],
    underline: ['border-(--foreground)! bg-transparent! text-(--foreground)!', 'border-transparent! bg-transparent! text-(--muted-foreground)!'],
    outline: ['border-(--foreground)! bg-(--foreground)! text-(--background)!', 'border-(--border)! bg-transparent! text-(--foreground)! hover:border-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)!'],
    joined: ['bg-(--foreground)! text-(--background)!', 'bg-transparent! text-(--foreground)!'],
    ruled: ['bg-(--foreground)! text-(--background)!', 'bg-transparent! text-(--muted-foreground)! hover:text-(--foreground)!']
  };
  function lookOf(btn, list) {
    var c = ' ' + btn.className + ' ';
    if (c.indexOf(' border-b-2 ') >= 0) return 'underline';
    if (c.indexOf(' px-6! ') >= 0) return 'outline';
    if (c.indexOf(' min-h-10! ') >= 0) {
      var bar = list.closest('[data-tabs-bar]');
      return bar && (' ' + bar.className + ' ').indexOf(' pb-4! ') >= 0 ? 'ruled' : 'joined';
    }
    return 'pills';
  }
  function isEmpty(panel) { return panel.querySelector(':scope > div > :empty') !== null; }
  function rowButton(panel) { return panel.querySelector(':scope > h2 > button[aria-controls]'); }
  function setRow(panel, open) {
    panel.toggleAttribute('data-open', open);
    var b = rowButton(panel);
    if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  // Opening one row closes the others of its group.
  function openRow(panel) {
    var group = panel.parentElement;
    if (group) Array.prototype.forEach.call(group.children, function (p) { if (p !== panel && rowButton(p)) setRow(p, false); });
    setRow(panel, true);
  }
  if (D.tabs) {
    all('[role=tabpanel] > h2 > button[aria-controls]').forEach(function (b) {
      b.addEventListener('click', function () {
        var panel = b.closest('[role=tabpanel]');
        if (panel.hasAttribute('data-open')) setRow(panel, false);
        else openRow(panel);
      });
    });
    all('[role=tablist]').forEach(function (list) {
      var buttons = Array.prototype.slice.call(list.children);
      var box = (list.closest('[data-tabs-bar]') || list).nextElementSibling;
      if (!box || !buttons.length) return;
      var look = LOOKS[lookOf(buttons[0], list)];
      var active = buttons.findIndex(function (b) { return b.getAttribute('aria-selected') === 'true'; });
      var panels = function () { return Array.prototype.slice.call(box.children); };
      var rows = panels().some(function (p) { return rowButton(p) !== null; });
      function pick(to) {
        if (to === active) return;
        active = to;
        buttons.forEach(function (b, i) {
          var on = i === to;
          b.setAttribute('aria-selected', on ? 'true' : 'false');
          b.tabIndex = i === Math.max(0, to) ? 0 : -1;
          swap(b, on ? look[1] : look[0], on ? look[0] : look[1]);
        });
        if (rows) {
          panels().forEach(function (p, i) { p.toggleAttribute('data-active', i === to); });
        } else {
          box.classList.remove('[&>*:not(:first-child)]:hidden', '[&>*]:hidden');
          panels().forEach(function (p, i) { p.hidden = i !== to; });
        }
        var btn = buttons[to];
        if (btn) requestAnimationFrame(function () { btn.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
      }
      buttons.forEach(function (b, i) { b.addEventListener('click', function () { pick(i); }); });
      var MOVES = {
        ArrowRight: function (i, n) { return (i + 1) % n; },
        ArrowLeft: function (i, n) { return (i - 1 + n) % n; },
        Home: function () { return 0; },
        End: function (_, n) { return n - 1; }
      };
      list.addEventListener('keydown', function (e) {
        var move = MOVES[e.key];
        if (!move) return;
        e.preventDefault();
        var n = buttons.length, ps = panels();
        var gone = function (i) { return rows && ps[i] !== undefined && isEmpty(ps[i]); };
        var to = move(Math.max(0, active), n);
        var step = e.key === 'ArrowLeft' || e.key === 'End' ? -1 : 1;
        for (var k = 0; k < n && gone(to); k++) to = (to + step + n) % n;
        pick(to);
        if (buttons[to]) buttons[to].focus();
      });
      if (!rows) return;
      // Rows: the first tab with something in it is the open one; a link into a tab opens it.
      function show(i) { if (i < 0) return; pick(i); var p = panels()[i]; if (p) openRow(p); }
      var first = panels().findIndex(function (p) { return !isEmpty(p); });
      if (first > 0) show(first);
      function follow(hash) {
        var target = hash.length > 1 ? doc.getElementById(hash.slice(1)) : null;
        var i = target ? panels().findIndex(function (p) { return p.contains(target); }) : -1;
        if (i < 0) return;
        show(i);
        requestAnimationFrame(function () { target.scrollIntoView({ block: 'start' }); });
      }
      follow(location.hash);
      doc.addEventListener('click', function (e) {
        var a = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null;
        if (a) follow(a.getAttribute('href') || '');
      });
    });
  }

  // ---- Accessories (kit-add-ons.tsx, product-extras.ts) ----
  var ticked = {};
  var rows = [];
  D.addOns.forEach(function (a) {
    var input = doc.getElementById(a.input);
    if (!input) return;
    var li = input.closest('li');
    var select = li && li.querySelector(':scope > select');
    var priceBox = li && li.querySelector(':scope > span');
    function picked() {
      var id = select ? select.value : null;
      return a.variants.filter(function (v) { return v.id === id; })[0] || a.variants.filter(function (v) { return v.ok; })[0] || a.variants[0];
    }
    function refusal(text) {
      var p = li.querySelector(':scope > p[role=alert]');
      li.classList.toggle('flex-wrap', Boolean(text));
      if (!text) { if (p) p.remove(); return; }
      if (!p) { p = doc.createElement('p'); p.className = 'm-0! basis-full buy-buttons__error text-small'; p.setAttribute('role', 'alert'); li.appendChild(p); }
      p.textContent = text;
    }
    function sync() {
      var v = picked();
      if (priceBox && v) priceBox.innerHTML = v.price;
      if (input.checked && v) ticked[a.item] = { productId: a.item, variantId: v.id };
      else delete ticked[a.item];
    }
    input.addEventListener('change', function () { refusal(null); sync(); });
    if (select) select.addEventListener('change', function () { refusal(null); sync(); });
    rows.push({ item: a.item, input: input, refusal: refusal });
  });
  // What any Add to cart for this product takes along, and how it says what the cart refused.
  window.bkExtras = {
    list: function (productId) {
      if (productId !== D.product) return [];
      return Object.keys(ticked).map(function (k) { return ticked[k]; });
    },
    taken: function (refused) {
      rows.forEach(function (r) {
        var why = refused && refused[r.item];
        if (why === undefined) { if (ticked[r.item]) { r.input.checked = false; delete ticked[r.item]; } r.refusal(null); }
        else r.refusal(why || null);
      });
    }
  };

  // ---- Sticky add to cart (components/sticky-atc.tsx) ----
  var S = D.sticky;
  var bar = S ? doc.querySelector('aside.sticky-atc') : null;
  if (!bar) return;
  var variant = S.variants.filter(function (v) { return v.ok; })[0] || S.variants[0];
  var submit = bar.querySelector('.sticky-atc__submit');
  var label = submit && submit.querySelector('span');
  var pending = false, added = false;
  function paint() {
    var title = bar.querySelector('.sticky-atc__variant');
    if (title) title.textContent = S.many && variant ? variant.title : '';
    var price = bar.querySelector('.sticky-atc__price');
    if (price && variant) price.innerHTML = variant.price;
    if (!submit) return;
    var ok = Boolean(variant && variant.ok);
    submit.disabled = !ok || pending;
    submit.classList.toggle('is-loading', pending);
    if (label) label.textContent = !ok ? S.sold : added ? 'Added' : S.add;
  }
  doc.addEventListener('variant:changed', function (e) {
    var d = e.detail;
    if (!d || d.productId !== D.product) return;
    variant = S.variants.filter(function (v) { return v.id === d.variantId; })[0] || variant;
    paint();
  });
  var anchor = doc.querySelector('[data-buy-buttons]');
  if (anchor && 'IntersectionObserver' in window) {
    var frame = 0;
    new IntersectionObserver(function (entries) {
      var entry = entries[0];
      var passed = Boolean(entry) && !entry.isIntersecting && entry.boundingClientRect.top < 0;
      cancelAnimationFrame(frame);
      bar.hidden = !passed;
      if (passed) frame = requestAnimationFrame(function () { bar.classList.add('is-visible'); });
      else bar.classList.remove('is-visible');
    }).observe(anchor);
  }
  function refusal(text) {
    var p = bar.querySelector(':scope > p[role=alert]');
    if (!text) { if (p) p.remove(); return; }
    if (!p) {
      p = doc.createElement('p');
      p.className = 'pointer-events-auto m-0! mt-2! rounded-(--radius-m) border border-solid border-(--color-line) bg-(--color-bg) px-3! py-2! text-[0.8125rem]! leading-snug! text-(--color-danger)!';
      p.setAttribute('role', 'alert');
      bar.appendChild(p);
    }
    p.textContent = text;
  }
  function addOne(id) {
    return fetch('/theme-actions/cart-add', {
      method: 'POST',
      body: JSON.stringify({ items: [{ id: id, quantity: 1 }] }),
      headers: { 'content-type': 'application/json', accept: 'application/json' }
    }).then(function (res) {
      if (res.ok) return null;
      return res.json().then(function (b) { return (b && (b.description || b.message)) || ''; }, function () { return ''; });
    }, function () { return ''; });
  }
  if (submit) submit.addEventListener('click', function () {
    if (!variant || !variant.ok || pending) return;
    refusal(null);
    pending = true;
    paint();
    var extras = window.bkExtras.list(D.product);
    addOne(variant.id).then(function (no) {
      if (no !== null) { refusal(no); return; }
      var refused = {};
      return extras.reduce(function (chain, x) {
        return chain.then(function () { return addOne(x.variantId).then(function (n) { if (n !== null) refused[x.productId] = n; }); });
      }, Promise.resolve()).then(function () {
        if (extras.length) window.bkExtras.taken(refused);
        // As the shim's `/cart/add.js` does on the React page: the cart frame opens the Cart drawer
        // app's drawer; with none the shopper stays here (`cartStay`, storefront `lib/cart-frame.ts`).
        window.dispatchEvent(new CustomEvent('commerce:cart-added', { detail: { button: submit, variantId: variant.id } }));
        added = true;
        setTimeout(function () { added = false; paint(); }, 2000);
      });
    }).then(function () { pending = false; paint(); });
  });
})();
"##;
